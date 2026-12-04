from __future__ import annotations

import glob
import os
import site
from pathlib import Path


def nvidia_bin_dirs() -> list[Path]:
	dirs: list[Path] = []
	seen: set[str] = set()
	roots = []
	try:
		roots.extend(site.getsitepackages())
	except Exception:
		pass
	try:
		roots.append(site.getusersitepackages())
	except Exception:
		pass
	for root in roots:
		if not root:
			continue
		for match in glob.glob(os.path.join(root, "nvidia", "*", "bin")):
			key = os.path.normcase(os.path.abspath(match))
			if key in seen or not os.path.isdir(match):
				continue
			seen.add(key)
			dirs.append(Path(match))
	return dirs


def ensure_cuda12_dll_search_path() -> list[str]:
	"""Make pip-installed CUDA 12 wheels (nvidia-*-cu12) visible to ctranslate2.

	System CUDA 11.x alone is not enough for current ctranslate2 (needs cublas64_12).
	"""
	added: list[str] = []
	path_prefix: list[str] = []
	for directory in nvidia_bin_dirs():
		text = str(directory)
		path_prefix.append(text)
		if hasattr(os, "add_dll_directory"):
			try:
				os.add_dll_directory(text)
				added.append(text)
			except OSError:
				pass
	if path_prefix:
		os.environ["PATH"] = os.pathsep.join(path_prefix + [os.environ.get("PATH", "")])
	return added
