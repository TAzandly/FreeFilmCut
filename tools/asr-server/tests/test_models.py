from asr_server.models import DEFAULT_TIER, TIERS, resolve_model_source


def test_three_tiers_and_default_turbo():
    assert DEFAULT_TIER == "large-v3-turbo"
    assert set(TIERS) == {"small", "medium", "large-v3-turbo"}
    for tier in TIERS:
        src = resolve_model_source(tier)
        assert src.local_dirname.endswith("-int8")
        assert src.hf_repo  # non-empty hub id or subtree path