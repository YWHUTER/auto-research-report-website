"""Read the original tool evidence for one owned turn; never rerun retrieval."""

import json

from .sse import AgentRuntimeError

SEARCH_TOOLS = ("kb_decision_search", "public_daily_search")
FIELDS = (
    "resourceId",
    "text",
    "sourceId",
    "sourceType",
    "sourceArchived",
    "score",
    "scoreKind",
    "modelId",
    "sourcePath",
    "title",
    "level",
    "reportId",
    "sectionId",
    "jsonPointer",
    "url",
    "reportUrl",
    "day",
)


def turn_sources(service, owner, turn_id):
    turn = service.turn_payload(owner, turn_id)
    session_id = turn["sessionId"]
    session = service._recovery_session(owner, session_id)
    hits, unavailable = [], 0
    if session["archived_at"] is not None:
        return dict(
            turnId=turn_id, sessionId=session_id, status="unavailable", hits=[], unavailableCount=1
        )
    with service.kb_store.connection(owner) as db:
        rows = db.execute(
            "SELECT call_id,tool_name,output_json,source_refs_json FROM agent_tool_calls WHERE turn_id=? AND tool_name IN (?,?) ORDER BY created_at,call_id LIMIT 21",
            (turn_id, *SEARCH_TOOLS),
        ).fetchall()
        for row in rows[:20]:
            try:
                output = json.loads(row["output_json"])
                refs = json.loads(row["source_refs_json"])
                if "hits" not in output and "results" not in output:
                    unavailable += 1
                    continue
                service.journal.verify_sources(owner, refs, session_id=session_id, db=db)
                for index, stored in enumerate(output.get("hits", output.get("results", []))[:50]):
                    if not isinstance(stored, dict):
                        continue
                    hit = {key: stored[key] for key in FIELDS if key in stored}
                    hit.setdefault("resourceId", row["call_id"] + ":" + str(index))
                    hit.setdefault("sourceId", refs[0] if refs else "")
                    hit.setdefault("sourcePath", "")
                    hit.setdefault("title", "")
                    hit.setdefault("level", 3)
                    hit.setdefault("sourceArchived", False)
                    hit.setdefault("score", None)
                    hit.setdefault("modelId", None)
                    if not isinstance(hit.get("text"), str):
                        continue
                    source = db.execute(
                        "SELECT source_type FROM kb_sources WHERE source_key=?", (hit["sourceId"],)
                    ).fetchone()
                    hit["sourceType"] = (
                        source[0]
                        if source
                        else (
                            "public_daily"
                            if row["tool_name"] == "public_daily_search"
                            else hit.get("sourceType", "unknown")
                        )
                    )
                    hits.append(hit)
            except (AgentRuntimeError, ValueError, TypeError, KeyError):
                # Do not return even titles/snippets when the old lineage is no longer readable.
                unavailable += 1
        result = service.skills.bounded_items(
            "hits",
            hits,
            limit=50,
            turnId=turn_id,
            sessionId=session_id,
            status="unavailable"
            if unavailable and not hits
            else "ready"
            if rows
            else "not_recorded",
            unavailableCount=unavailable,
            callsTruncated=len(rows) > 20,
        )
        # Recheck all returned lineage at the final read boundary too.
        try:
            for row in rows[:20]:
                output = json.loads(row["output_json"])
                if output.get("hits") or output.get("results"):
                    service.journal.verify_sources(
                        owner, json.loads(row["source_refs_json"]), session_id=session_id, db=db
                    )
        except (AgentRuntimeError, ValueError, TypeError):
            result.update(hits=[], status="unavailable", unavailableCount=max(1, unavailable))
    service._recovery_session(owner, session_id)
    return result
