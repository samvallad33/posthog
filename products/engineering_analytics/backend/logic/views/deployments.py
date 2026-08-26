"""Curated view over a repo's GitHub deployments, joined to the status that made them live.

A deployment row records only the request to deploy a ref; the change is serving at the first
``success`` status on it. Deployments that never succeeded shipped nothing, so they drop here.

GitHub's ``production_environment`` flag is optional and many repos never set it, so
``is_production`` falls back to the environment's name.
"""

SUCCESS_STATE = "success"

# `prod`, `production`, `prod-us`, `production_eu`. Anchored so `preview-pr-123` and `reproduction`
# do not read as production.
_PRODUCTION_NAME_PATTERN = "^prod(uction)?([-_.].*)?$"


def build_query(*, deployments_table: str, statuses_table: str) -> str:
    return f"""
        SELECT environment, is_production, created_at, succeeded_at
        FROM (
            SELECT
                d.environment AS environment,
                (d.production_environment
                    OR match(lower(d.environment), '{_PRODUCTION_NAME_PATTERN}')) AS is_production,
                parseDateTimeBestEffort(d.created_at) AS created_at,
                minIf(parseDateTimeBestEffort(s.created_at), s.state = '{SUCCESS_STATE}') AS succeeded_at
            FROM {deployments_table} AS d
            LEFT JOIN {statuses_table} AS s ON s.deployment_id = d.id
            GROUP BY d.id, d.environment, d.production_environment, d.created_at
        )
        WHERE created_at IS NOT NULL AND succeeded_at IS NOT NULL
    """
