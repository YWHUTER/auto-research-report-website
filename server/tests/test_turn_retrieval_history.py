import json
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
import test_agent_runtime_and_sse as runtime_tests
from test_agent_runtime_and_sse import (
    ORIGIN,
    OTHER,
    OWNER,
    OfflineClient,
    app_for,
    headers,
    reserve,
    terminal,
)

env = runtime_tests.env


def saved_turn(env, hits=None, *, record=True, refs=()):
    row = reserve(env)
    if record:
        with env.kb.transaction(OWNER) as db:
            db.execute(
                "INSERT INTO agent_tool_calls(call_id,turn_id,tool_name,output_json,source_refs_json,created_at) VALUES(?,?,'kb_decision_search',?,?,?)",
                (
                    str(uuid4()),
                    row["turn_id"],
                    json.dumps({"hits": hits or []}),
                    json.dumps(refs),
                    env.clock(),
                ),
            )
    terminal(env, row)
    return row


def evidence(text="ORIGINAL EVIDENCE"):
    return dict(
        resourceId="node-1",
        sourceId="daily-1",
        title="Original title",
        text=text,
        sourcePath="2026-12-05 > Original title",
        sourceType="public_daily",
        level=3,
        score=0.8,
        modelId=None,
        sourceArchived=False,
        url="https://example.org/source",
    )


def read(client, row):
    return client.get(f"/api/agent/turns/{row['turn_id']}/sources")


def test_completed_turn_keeps_its_original_evidence_across_new_turns_and_reloads(env):
    env.kb.upsert_kb_source(OWNER, "daily-1", source_type="public_daily")
    first = saved_turn(env, [evidence()], refs=["daily-1"])
    second = saved_turn(env, [evidence("SECOND TURN")], refs=["daily-1"])
    app, runtime = app_for(env)
    runtime.skills.kb_decision_search = AsyncMock(
        side_effect=AssertionError("must not search again")
    )
    with OfflineClient(app, base_url=ORIGIN, headers=headers(env)) as client:
        a = read(client, first)
        assert a.status_code == 200, a.text
        assert a.json()["turnId"] == first["turn_id"]
        assert a.json()["hits"][0]["text"] == "ORIGINAL EVIDENCE"
        assert read(client, second).json()["hits"][0]["text"] == "SECOND TURN"
        env.clock.now += 601  # The SSE replay window may expire; the saved tool result must not.
        assert read(client, first).json()["hits"] == a.json()["hits"]
        assert "no-store" in a.headers["cache-control"]
    runtime.skills.kb_decision_search.assert_not_called()


@pytest.mark.parametrize("revocation", ["blocked", "settings"])
def test_unreadable_evidence_never_returns_titles_urls_or_snippets(env, revocation):
    env.kb.upsert_kb_source(OWNER, "daily-1", source_type="public_daily")
    row = saved_turn(env, [evidence("SECRET SNIPPET")], refs=["daily-1"])
    if revocation == "blocked":
        with env.kb.transaction(OWNER) as db:
            db.execute("UPDATE kb_sources SET state='blocked' WHERE source_key='daily-1'")
    else:
        env.control.upsert_project_settings(OWNER, env.studies[OWNER], use_public_daily=False)
    app, _ = app_for(env)
    with OfflineClient(app, base_url=ORIGIN, headers=headers(env)) as client:
        result = read(client, row)
        assert result.status_code == 200
        assert result.json()["status"] == "unavailable"
        assert result.json()["hits"] == []
        assert "SECRET" not in result.text and "Original title" not in result.text


def test_other_owner_cannot_read_turn_sources(env):
    row = saved_turn(env)
    app, _ = app_for(env, owner=OTHER)
    with OfflineClient(app, base_url=ORIGIN, headers=headers(env, OTHER)) as client:
        assert read(client, row).status_code == 404


def test_distinguishes_zero_hits_from_missing_historical_record(env):
    zero = saved_turn(env)
    missing = saved_turn(env, record=False)
    app, _ = app_for(env)
    with OfflineClient(app, base_url=ORIGIN, headers=headers(env)) as client:
        assert read(client, zero).json()["status"] == "ready"
        assert read(client, zero).json()["hits"] == []
        assert read(client, missing).json()["status"] == "not_recorded"


def test_evidence_response_is_bounded_and_deleted_sessions_are_denied(env):
    row = saved_turn(env, [evidence("large " * 20000)])
    app, _ = app_for(env)
    with OfflineClient(app, base_url=ORIGIN, headers=headers(env)) as client:
        result = read(client, row)
        assert result.status_code == 200 and len(result.content) <= 32000
        with env.kb.transaction(OWNER) as db:
            db.execute(
                "UPDATE agent_sessions SET deleted_at=? WHERE session_id=?",
                (env.clock(), row["session_id"]),
            )
        assert read(client, row).status_code == 404
