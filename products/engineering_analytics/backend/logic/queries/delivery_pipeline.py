"""Curated query: the legs between a PR opening and its change serving production.

``created_at`` -> first merge-queue gate run -> ``merged_at`` -> first production deploy succeeding.

Nothing records when a PR entered the queue: Trunk keeps only each entry's last transition, and
GitHub's ``enqueued`` events exist only for its own native queue. The first gate run starting is the
earliest queue activity in the data, so review, rework, idle, and the wait for a slot stay fused in
one leg.

A production deploy ships many merges at once, so a ``merge_commit_sha`` match finds only the merges
that happened to be a deploy's tip (~25% here). The first deploy *requested* after the merge covers
the rest, and requested rather than succeeded because a deploy succeeding moments after a merge was
cut before it.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta

from posthog.hogql import ast

from products.engineering_analytics.backend.facade.contracts import DeliveryPipeline, DeliveryStage, DeliveryStageTiming
from products.engineering_analytics.backend.logic.queries._curated import CuratedGitHubSource, opt_float
from products.engineering_analytics.backend.logic.queries._workflow_filters import (
    date_to_filter_clause,
    run_started_floor_constant,
)

# Gate runs start hours before their merge; matches the merge-queue overview's lookback.
_GATE_LOOKBACK = timedelta(days=7)

_HUMAN_MERGES = "NOT pr.is_bot AND NOT pr.is_draft"

# An outer join lands NULL or the epoch for a missed row depending on ``join_use_nulls``.
_EPOCH = "toDateTime(0)"


def _observed(expr: str) -> str:
    return f"nullIf(ifNull({expr}, {_EPOCH}), {_EPOCH})"


# ASOF requires an equality before its inequality; a PR matches a deploy by time alone, so the
# constant ``join_key`` only satisfies that form.
_PIPELINE_SELECT = f"""
    WITH
        __DEPLOYS_CTE__
        gate_by_pr AS (
            SELECT pr_number, min(run_started_at) AS first_gate_at
            FROM __RUNS_SOURCE__ AS r
            WHERE r.is_merge_queue AND r.run_started_at >= {{gate_from}}
            GROUP BY pr_number
        ),
        merged AS (
            SELECT
                1 AS join_key,
                pr.created_at AS opened_at,
                pr.merged_at AS merged_at,
                {_observed("g.first_gate_at")} AS raw_gate_at
            FROM __PR_SOURCE__ AS pr
            LEFT JOIN gate_by_pr AS g ON g.pr_number = pr.number
            WHERE pr.merged_at IS NOT NULL AND pr.merged_at >= {{prev_from}} AND {_HUMAN_MERGES}
                __DATE_TO_MERGED__
        )
    SELECT
        countIf(__CUR__) AS merged_prs,
        countIf(gate_at IS NOT NULL AND __CUR__) AS gate_prs,
        quantileIf(0.5)(dateDiff('second', opened_at, gate_at), __CUR__) AS open_to_gate_p50,
        quantileIf(0.9)(dateDiff('second', opened_at, gate_at), __CUR__) AS open_to_gate_p90,
        quantileIf(0.5)(dateDiff('second', gate_at, merged_at), __CUR__) AS gate_to_merge_p50,
        quantileIf(0.9)(dateDiff('second', gate_at, merged_at), __CUR__) AS gate_to_merge_p90,
        countIf(live_at IS NOT NULL AND __CUR__) AS live_prs,
        quantileIf(0.5)(dateDiff('second', merged_at, live_at), __CUR__) AS merge_to_live_p50,
        quantileIf(0.9)(dateDiff('second', merged_at, live_at), __CUR__) AS merge_to_live_p90,
        quantileIf(0.5)(dateDiff('second', opened_at, live_at), __CUR__) AS open_to_live_p50,
        quantileIf(0.5)(dateDiff('second', opened_at, live_at), __PREV__) AS open_to_live_p50_prev
    FROM (
        SELECT
            m.opened_at AS opened_at,
            m.merged_at AS merged_at,
            -- A gate run after the merge is the queue bisecting a later failure, not this PR landing.
            if(m.raw_gate_at <= m.merged_at, m.raw_gate_at, NULL) AS gate_at,
            __LIVE_AT__ AS live_at
        FROM merged AS m
        __DEPLOY_JOIN__
    )
"""

# Without the deploys pair synced the CTE, the join, and the timestamp all drop out, and the same
# statement computes the two legs that remain.
_NO_DEPLOY_JOIN = ""
_NO_DEPLOYS_CTE = ""
# A NULL that still carries a DateTime type, so the legs' dateDiff keeps a column to work on.
_NO_LIVE_AT = _observed(_EPOCH)

_DEPLOYS_CTE = """production_deploys AS (
            SELECT 1 AS join_key, created_at AS requested_at, succeeded_at
            FROM __DEPLOYS_SOURCE__
            WHERE is_production AND created_at >= {prev_from}
        ),"""

_DEPLOY_JOIN = """ASOF LEFT JOIN production_deploys AS d
            ON m.join_key = d.join_key AND m.merged_at <= d.requested_at"""

_PRODUCTION_ENVIRONMENTS_SELECT = """
    SELECT DISTINCT environment
    FROM __DEPLOYS_SOURCE__
    WHERE is_production AND created_at >= {date_from}
    ORDER BY environment
"""


@dataclass(frozen=True, kw_only=True)
class _Timings:
    median: float | None
    p90: float | None
    pr_count: int


def _stage(stage: DeliveryStage, timings: _Timings) -> DeliveryStageTiming:
    return DeliveryStageTiming(
        stage=stage,
        median_seconds=timings.median,
        p90_seconds=timings.p90,
        pr_count=timings.pr_count,
    )


def _empty(deploys_available: bool) -> DeliveryPipeline:
    return DeliveryPipeline(
        merged_pr_count=0,
        stages=[_stage(stage, _Timings(median=None, p90=None, pr_count=0)) for stage in DeliveryStage],
        median_open_to_live_seconds=None,
        median_open_to_live_seconds_prev=None,
        open_to_live_pr_count=0,
        production_environments=[],
        deploys_available=deploys_available,
    )


def query_delivery_pipeline(
    *,
    curated: CuratedGitHubSource,
    date_from: datetime,
    date_to: datetime | None,
    prev_from: datetime,
) -> DeliveryPipeline:
    """The open -> gate -> merge -> live legs for [date_from, date_to], keyed on merge time.

    Production deploys are scanned with no upper bound: a PR merged near the window's end is served
    by a deploy after it, and capping at ``date_to`` would report it as never reaching production.
    """
    deploys_source = curated.deployments_source()
    gate_from = prev_from - _GATE_LOOKBACK
    current = "(merged_at >= {date_from}" + (" AND merged_at <= {date_to})" if date_to is not None else ")")
    previous = "(merged_at >= {prev_from} AND merged_at < {date_from})"
    placeholders: dict[str, ast.Expr] = {
        "date_from": ast.Constant(value=date_from),
        "prev_from": ast.Constant(value=prev_from),
        "gate_from": ast.Constant(value=gate_from),
        "run_started_floor": run_started_floor_constant(gate_from),
    }
    date_to_merged_clause = date_to_filter_clause(date_to, placeholders, column="pr.merged_at")
    sql = (
        _PIPELINE_SELECT.replace("__CUR__", current)
        .replace("__PREV__", previous)
        .replace("__RUNS_SOURCE__", curated.run_source(started_floor=True))
        .replace("__PR_SOURCE__", curated.pr_source())
        .replace("__DEPLOYS_CTE__", _DEPLOYS_CTE if deploys_source else _NO_DEPLOYS_CTE)
        .replace("__DEPLOYS_SOURCE__", deploys_source or "")
        .replace("__DEPLOY_JOIN__", _DEPLOY_JOIN if deploys_source else _NO_DEPLOY_JOIN)
        .replace("__LIVE_AT__", _observed("d.succeeded_at") if deploys_source else _NO_LIVE_AT)
        .replace("__DATE_TO_MERGED__", date_to_merged_clause)
    )
    response = curated.run(sql, query_type="engineering_analytics.delivery_pipeline", placeholders=placeholders)
    if not response.results:
        return _empty(deploys_source is not None)
    (
        merged_prs,
        gate_prs,
        open_to_gate_p50,
        open_to_gate_p90,
        gate_to_merge_p50,
        gate_to_merge_p90,
        live_prs,
        merge_to_live_p50,
        merge_to_live_p90,
        open_to_live_p50,
        open_to_live_p50_prev,
    ) = response.results[0]
    gate_count = int(gate_prs or 0)
    live_count = int(live_prs or 0)
    return DeliveryPipeline(
        merged_pr_count=int(merged_prs or 0),
        stages=[
            _stage(
                DeliveryStage.OPEN_TO_GATE,
                _Timings(median=opt_float(open_to_gate_p50), p90=opt_float(open_to_gate_p90), pr_count=gate_count),
            ),
            _stage(
                DeliveryStage.GATE_TO_MERGE,
                _Timings(median=opt_float(gate_to_merge_p50), p90=opt_float(gate_to_merge_p90), pr_count=gate_count),
            ),
            _stage(
                DeliveryStage.MERGE_TO_LIVE,
                _Timings(median=opt_float(merge_to_live_p50), p90=opt_float(merge_to_live_p90), pr_count=live_count),
            ),
        ],
        median_open_to_live_seconds=opt_float(open_to_live_p50),
        median_open_to_live_seconds_prev=opt_float(open_to_live_p50_prev),
        open_to_live_pr_count=live_count,
        production_environments=_query_production_environments(
            curated=curated, deploys_source=deploys_source, date_from=date_from
        ),
        deploys_available=deploys_source is not None,
    )


def _query_production_environments(
    *, curated: CuratedGitHubSource, deploys_source: str | None, date_from: datetime
) -> list[str]:
    """The environment names the deploy leg counted. Its own scan: a different grain from the
    per-PR aggregate, over the handful of environments a repo deploys to."""
    if deploys_source is None:
        return []
    sql = _PRODUCTION_ENVIRONMENTS_SELECT.replace("__DEPLOYS_SOURCE__", deploys_source)
    response = curated.run(
        sql,
        query_type="engineering_analytics.delivery_pipeline_environments",
        placeholders={"date_from": ast.Constant(value=date_from)},
    )
    return [str(row[0]) for row in response.results if row[0]]
