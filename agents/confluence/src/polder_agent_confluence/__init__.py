"""Polder agent that indexes wiki space exports for retrieval."""

# FAISS and torch each bring an OpenMP runtime; on macOS the second one would abort the
# process. Set the opt-out before anything imports torch.
from polder_sdk.device import allow_duplicate_openmp

allow_duplicate_openmp()
