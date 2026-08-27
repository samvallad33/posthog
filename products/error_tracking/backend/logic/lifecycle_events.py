"""CDP internal events for user-driven issue lifecycle transitions.

Ingestion-driven transitions (created, reopened, spiking) are emitted by cymbal's
notifications worker (rust/cymbal/src/modes/notifications). These helpers cover the
transitions that happen in Django so destinations subscribed to issue lifecycle
events see the full picture.
"""

import json
import uuid
from typing import Any, Optional

from django.db import transaction

import structlog

from posthog.api.shared import UserBasicSerializer
from posthog.cdp.internal_events import InternalEventEvent, InternalEventPerson, produce_internal_event
from posthog.models.user import User

from products.error_tracking.backend.models import ErrorTrackingIssue, ErrorTrackingIssueFingerprintV2

logger = structlog.get_logger(__name__)

ISSUE_RESOLVED_EVENT = "$error_tracking_issue_resolved"
ISSUE_SUPPRESSED_EVENT = "$error_tracking_issue_suppressed"
ISSUE_ASSIGNED_EVENT = "$error_tracking_issue_assigned"
ISSUE_MERGED_EVENT = "$error_tracking_issue_merged"
# Cymbal emits this same event when an ingested exception reopens an issue; manual
# reopens reuse it so reopened alerts cover both paths.
ISSUE_REOPENED_EVENT = "$error_tracking_issue_reopened"

STATUS_CHANGE_EVENTS: dict[str, str] = {
    ErrorTrackingIssue.Status.ACTIVE: ISSUE_REOPENED_EVENT,
    ErrorTrackingIssue.Status.RESOLVED: ISSUE_RESOLVED_EVENT,
    ErrorTrackingIssue.Status.SUPPRESSED: ISSUE_SUPPRESSED_EVENT,
}


def status_label(status: str) -> str:
    # Cymbal emits display-cased status values ("Active", "Resolved") on the
    # ingestion-driven events; keep the same shape here so filters match both.
    try:
        return str(ErrorTrackingIssue.Status(status).label)
    except ValueError:
        return status


def assignee_property(assignee: dict[str, Any]) -> str:
    # Wire-compatible with cymbal's `Assignee` serialization on created/reopened events
    # (compact serde JSON, adjacently tagged, numeric user ids and string role ids), so
    # exact-match filters on the assignee property behave the same across all events.
    assignee_id = int(assignee["id"]) if assignee["type"] == "user" else str(assignee["id"])
    return json.dumps({"type": assignee["type"], "id": assignee_id}, separators=(",", ":"))


def produce_issue_lifecycle_event_on_commit(
    *,
    event: str,
    issue: ErrorTrackingIssue,
    user: Optional[User],
    status: Optional[str] = None,
    extra_properties: Optional[dict[str, Any]] = None,
) -> None:
    # Snapshot everything now: the issue row may be mutated again (or deleted, for
    # merge sources) before the surrounding transaction commits.
    team_id = issue.team_id
    # Destination message templates deep-link issues via `fingerprint` (see the
    # error tracking sub-templates). Manual transitions have no triggering
    # exception, so any of the issue's fingerprints keeps those links working;
    # `exception_timestamp` stays absent so the issue scene falls back to the
    # issue's latest exception instead of an empty window around the mutation.
    fingerprint = (
        ErrorTrackingIssueFingerprintV2.objects.filter(team_id=team_id, issue_id=issue.id)
        .values_list("fingerprint", flat=True)
        .first()
    )
    issue_id = str(issue.id)
    issue_name = issue.name
    issue_description = issue.description
    # The notification id names both the internal event and the alert delivery
    # workflow, so redelivered starts and retries stay idempotent per transition.
    notification_id = str(uuid.uuid4())
    properties: dict[str, Any] = {
        "name": issue_name,
        "description": issue_description,
        "status": status_label(status if status is not None else issue.status),
        **({"fingerprint": fingerprint} if fingerprint is not None else {}),
        **(extra_properties or {}),
    }
    internal_event = InternalEventEvent(event=event, distinct_id=issue_id, properties=properties, uuid=notification_id)

    person = None
    actor_email: Optional[str] = None
    if user is not None:
        user_data = UserBasicSerializer(user).data
        person = InternalEventPerson(id=str(user_data["id"]), properties=dict(user_data))
        actor_email = user.email

    def _produce() -> None:
        # Importing the dispatcher pulls in the temporal package aggregator, which
        # loads every worker-only workflow module; keep it off the web import path.
        from products.error_tracking.backend.temporal.alerts.dispatch import (  # noqa: PLC0415
            start_alert_delivery_workflow,
        )

        try:
            produce_internal_event(team_id=team_id, event=internal_event, person=person)
        except Exception:
            # Already logged by produce_internal_event; alert emission must never
            # fail the mutation that triggered it.
            pass
        # Dispatch is deliberately synchronous here: it is double-gated (alert rows,
        # then flag), swallows every failure, and only flagged teams with alerts pay
        # the cost. A queued dispatch is planned before any broad rollout.
        status_property = properties.get("status")
        assignee_property_value = properties.get("assignee")
        start_alert_delivery_workflow(
            team_id=team_id,
            event=event,
            issue_id=issue_id,
            notification_id=notification_id,
            issue_name=issue_name,
            issue_description=issue_description,
            status=status_property if isinstance(status_property, str) else None,
            assignee=assignee_property_value if isinstance(assignee_property_value, str) else None,
            actor_email=actor_email,
        )

    transaction.on_commit(_produce)
