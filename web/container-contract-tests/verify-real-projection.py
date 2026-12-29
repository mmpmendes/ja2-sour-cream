#!/usr/bin/env python3
"""Verify a future disposable two-view projection trace. No process/network/map/save IO.
Input is an explicit, sanitized fixture JSON exported from the authorized UI
and corresponding replica acknowledgements, never a private ground journal.
"""
import json
import sys
from pathlib import Path


def verify(trace):
    assert set(trace) == {"kind", "case", "grid", "steps"}
    assert trace["kind"] == "sc13-disposable-container-projection-v1"
    assert trace["case"] == "ordinary-closed-box-fov"
    grid = trace["grid"]
    assert type(grid) is int and 0 <= grid < 25600
    steps = trace["steps"]
    assert [s["label"] for s in steps] == [
        "owner1-near", "owner2-away", "owner1-away", "owner2-near"
    ]
    for step, owner, expected in zip(steps, [1, 2, 1, 2], [True, False, False, True]):
        assert set(step) == {"label", "source", "replica"}
        source, replica = step["source"], step["replica"]
        assert set(source) == {"view", "epoch", "generation", "revision", "world", "containers", "groundAtBox"}
        assert set(replica) == {"view", "epoch", "generation", "revision", "world", "containers", "groundAtBox"}
        assert type(source["epoch"]) is int and source["epoch"] > 0
        assert type(source["generation"]) is int and source["generation"] >= 0
        assert type(source["revision"]) is int and source["revision"] > 0
        assert type(source["world"]) is int and source["world"] >= 0
        assert source["view"] == owner and source == replica
        boxes = source["containers"]
        assert isinstance(boxes, list) and len(boxes) <= 64
        assert all(set(b) == {"id", "open"} and type(b["id"]) is int and 0 <= b["id"] < 25600 and type(b["open"]) is bool for b in boxes)
        assert len({b["id"] for b in boxes}) == len(boxes)
        matches = [b for b in boxes if b["id"] == grid]
        assert matches == ([{"id": grid, "open": False}] if expected else [])
        # The fixture box is closed and seeded only via original editor or
        # known disposable fixture; no item identity/content is exported.
        assert source["groundAtBox"] == 0
    first = steps[0]["source"]
    assert all(s["source"]["epoch"] == first["epoch"] and s["source"]["world"] == first["world"] for s in steps)
    assert steps[2]["source"]["revision"] > first["revision"]
    assert steps[3]["source"]["revision"] > steps[1]["source"]["revision"]
    assert [s["source"]["generation"] for s in steps] == sorted(s["source"]["generation"] for s in steps)


def synthetic_trace():
    def step(label, owner, rev, gen, visible):
        source = {"view": owner, "epoch": 1, "generation": gen, "revision": rev,
                  "world": 1234, "containers": [{"id": 865, "open": False}] if visible else [], "groundAtBox": 0}
        return {"label": label, "source": source, "replica": json.loads(json.dumps(source))}
    return {"kind": "sc13-disposable-container-projection-v1", "case": "ordinary-closed-box-fov", "grid": 865,
            "steps": [step("owner1-near", 1, 2, 10, True), step("owner2-away", 2, 3, 10, False),
                      step("owner1-away", 1, 4, 11, False), step("owner2-near", 2, 5, 12, True)]}


if __name__ == "__main__":
    if len(sys.argv) == 2 and sys.argv[1] == "--self-test":
        verify(synthetic_trace())
        for mutate in (
            lambda t: t["steps"][1]["source"]["containers"].append({"id": 865, "open": False}),
            lambda t: t["steps"][0]["replica"]["containers"].clear(),
            lambda t: t["steps"][0]["source"].update(groundAtBox=1),
            lambda t: t["steps"][2]["source"].update(revision=1),
            lambda t: t["steps"][3]["source"].update(world=1235),
        ):
            sample = synthetic_trace()
            mutate(sample)
            try:
                verify(sample)
            except AssertionError:
                continue
            raise AssertionError("Expected rejection")
        print("Trace verifier self-test: 6/6 synthetic checks (not engine evidence)")
    elif len(sys.argv) == 2:
        path = Path(sys.argv[1])
        assert path.is_file() and not path.is_symlink() and path.stat().st_size <= 262144
        verify(json.loads(path.read_text()))
        print("Disposable projection trace contract passed (supplied evidence; does not itself prove engine origin)")
    else:
        raise SystemExit("usage: verify-real-projection.py --self-test | disposable-projection-trace.json")
