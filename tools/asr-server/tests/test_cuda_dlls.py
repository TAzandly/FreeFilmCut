from asr_server.cuda_dlls import ensure_cuda12_dll_search_path, nvidia_bin_dirs


def test_ensure_cuda12_dll_search_path_runs():
	# Should not raise even when nvidia wheels are absent.
	added = ensure_cuda12_dll_search_path()
	assert isinstance(added, list)
	assert isinstance(nvidia_bin_dirs(), list)
