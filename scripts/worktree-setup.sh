#!/usr/bin/env bash
# Extra setup for a new worktree, run last by the shared `worktree-setup` command (bernoussama/agents).
# Links the git-ignored images (about 1.4 GB) from the main checkout instead of copying or rebuilding them.
# Before rebuilding an image in a worktree, delete its link: writing through it changes the main checkout's file.
set -euo pipefail
shopt -s nullglob

for dir in public/toolchains public/distros; do
  mkdir -p "$dir"
  for file in "$T3CODE_PROJECT_ROOT/$dir"/*; do
    link=$dir/${file##*/}
    [[ -e $link || -L $link ]] || ln -s "$file" "$link"
  done
done
