/**
 * Fast direct AVR build pipeline for standard Arduino AVR boards (Uno, Nano).
 *
 * Bypasses `arduino-cli` startup, repeated `avr-g++ -E` library discovery,
 * `arduino-ctags`, and per-link `-flto` re-optimization of libraries, while
 * sharing compiled library archives and non-LTO core archives across sketches
 * per FQBN under `/var/cache/embed-ide/avr-fast/<fqbn>/`.
 */

export interface FastAvrBoardConfig {
  fqbn: string;
  slug: string;
  mcu: string;
  fCpu: string;
  boardMacro: string;
  variant: string;
  maxFlashBytes: number;
  maxRamBytes: number;
  /** Precompiled slim-LTO core slug under `/opt/toolchains/core-cache/`, if any. */
  coreCacheSlug?: string;
}

const FAST_AVR_BOARDS: Readonly<Record<string, FastAvrBoardConfig>> = {
  "arduino:avr:uno": {
    fqbn: "arduino:avr:uno",
    slug: "arduino_avr_uno",
    mcu: "atmega328p",
    fCpu: "16000000L",
    boardMacro: "ARDUINO_AVR_UNO",
    variant: "standard",
    maxFlashBytes: 32256,
    maxRamBytes: 2048,
    coreCacheSlug: "arduino_avr_uno",
  },
  "arduino:avr:nano": {
    fqbn: "arduino:avr:nano",
    slug: "arduino_avr_nano",
    mcu: "atmega328p",
    fCpu: "16000000L",
    boardMacro: "ARDUINO_AVR_NANO",
    variant: "eightanaloginputs",
    maxFlashBytes: 30720,
    maxRamBytes: 2048,
  },
};

export function getFastAvrBoardConfig(fqbn: string): FastAvrBoardConfig | null {
  return FAST_AVR_BOARDS[fqbn] ?? null;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * AWK program that concatenates `.ino`/`.pde` files with `#line` directives and
 * injects forward declarations for top-level functions before the first function
 * definition so calls before definitions compile like `arduino-cli`.
 */
export const INO_PREPROCESS_AWK = String.raw`
function trim(s) {
  sub(/^[ \t\r\n]+/, "", s)
  sub(/[ \t\r\n]+$/, "", s)
  return s
}

function strip_default_args(sig,   open_p, before, params, out, depth, i, ch, in_def, in_str, esc) {
  open_p = index(sig, "(")
  if (open_p == 0) return sig
  before = substr(sig, 1, open_p)
  params = substr(sig, open_p + 1)
  out = before
  depth = 1
  in_def = 0
  in_str = ""
  esc = 0
  for (i = 1; i <= length(params); i++) {
    ch = substr(params, i, 1)
    if (in_str != "") {
      if (esc) { esc = 0 }
      else if (ch == "\\") { esc = 1 }
      else if (ch == in_str) { in_str = "" }
      if (!in_def) out = out ch
      continue
    }
    if (ch == "\"" || ch == "'") {
      in_str = ch
      if (!in_def) out = out ch
      continue
    }
    if (ch == "(" || ch == "[" || ch == "{" || ch == "<") {
      depth++
      if (!in_def) out = out ch
      continue
    }
    if (ch == ")" || ch == "]" || ch == "}" || ch == ">") {
      if (ch == ")" && depth == 1) {
        in_def = 0
        out = out ch
        out = out substr(params, i + 1)
        break
      }
      if (depth > 1) depth--
      if (!in_def) out = out ch
      continue
    }
    if (ch == "," && depth == 1) {
      in_def = 0
      out = out ch
      continue
    }
    if (ch == "=" && depth == 1 && !in_def) {
      in_def = 1
      continue
    }
    if (!in_def) out = out ch
  }
  return out
}

function maybe_record_proto(cand, line_idx,   s, before_paren, head) {
  s = cand
  gsub(/[\r\n\t]+/, " ", s)
  gsub(/  +/, " ", s)
  s = trim(s)
  if (s == "" || index(s, "(") == 0 || index(s, ")") == 0) return
  if (s ~ /^[ \t]*#/) return
  if (s ~ /^(if|for|while|switch|catch|else|do|return|case|default)([ \t(]|$)/) return
  if (s ~ /^(struct|class|enum|union|typedef|namespace|template|extern|ISR|SIGNAL|EMPTY_INTERRUPT)([ \t(]|$)/) return
  if (index(s, "::") > 0) return
  before_paren = substr(s, 1, index(s, "(") - 1)
  if (index(before_paren, "=") > 0) return
  # Must have at least a return type and a function name before "("
  head = trim(before_paren)
  if (head !~ /[A-Za-z_][A-Za-z0-9_]*[ \t*&]+[A-Za-z_][A-Za-z0-9_]*$/) return
  if (first_fn_idx == 0) first_fn_idx = line_idx
  proto_count++
  protos[proto_count] = strip_default_args(s) ";"
}

BEGIN {
  total_lines = 0
  brace_depth = 0
  in_block_comment = 0
  stmt = ""
  stmt_start_idx = 0
  first_fn_idx = 0
  proto_count = 0
  cur_file = ""
}

FNR == 1 {
  cur_file = FILENAME
  total_lines++
  out_lines[total_lines] = "#line 1 \"" cur_file "\""
  out_file[total_lines] = cur_file
  out_lno[total_lines] = 1
  # Reset statement accumulator at file boundaries
  if (brace_depth == 0) {
    stmt = ""
    stmt_start_idx = 0
  }
}

{
  raw = $0
  sub(/\r$/, "", raw)
  total_lines++
  out_lines[total_lines] = raw
  out_file[total_lines] = cur_file
  out_lno[total_lines] = FNR

  # Strip comments and string/char literals for structural scanning
  n = length(raw)
  clean = ""
  i = 1
  in_str = ""
  esc = 0
  while (i <= n) {
    ch = substr(raw, i, 1)
    nxt = (i < n) ? substr(raw, i + 1, 1) : ""
    if (in_block_comment) {
      if (ch == "*" && nxt == "/") {
        in_block_comment = 0
        i += 2
      } else {
        i++
      }
      continue
    }
    if (in_str != "") {
      if (esc) { esc = 0 }
      else if (ch == "\\") { esc = 1 }
      else if (ch == in_str) { in_str = "" }
      i++
      continue
    }
    if (ch == "/" && nxt == "/") break
    if (ch == "/" && nxt == "*") {
      in_block_comment = 1
      i += 2
      continue
    }
    if (ch == "\"" || ch == "'") {
      in_str = ch
      clean = clean " "
      i++
      continue
    }
    clean = clean ch
    i++
  }

  # Ignore preprocessor lines at brace depth 0
  if (brace_depth == 0 && clean ~ /^[ \t]*#/) {
    stmt = ""
    stmt_start_idx = 0
    next
  }

  m = length(clean)
  for (i = 1; i <= m; i++) {
    ch = substr(clean, i, 1)
    if (ch == "{") {
      if (brace_depth == 0) {
        maybe_record_proto(stmt, stmt_start_idx > 0 ? stmt_start_idx : total_lines)
        stmt = ""
        stmt_start_idx = 0
      }
      brace_depth++
    } else if (ch == "}") {
      if (brace_depth > 0) brace_depth--
      if (brace_depth == 0) {
        stmt = ""
        stmt_start_idx = 0
      }
    } else if (brace_depth == 0) {
      if (ch == ";") {
        stmt = ""
        stmt_start_idx = 0
      } else {
        if (stmt == "" && ch !~ /[ \t]/) {
          stmt_start_idx = total_lines
        }
        stmt = stmt ch
      }
    }
  }
  if (brace_depth == 0 && stmt != "") {
    stmt = stmt " "
  }
}

END {
  print "#include <Arduino.h>"
  injected = 0
  for (i = 1; i <= total_lines; i++) {
    if (!injected && proto_count > 0 && i == first_fn_idx) {
      for (p = 1; p <= proto_count; p++) {
        print protos[p]
      }
      print "#line " out_lno[i] " \"" out_file[i] "\""
      injected = 1
    }
    print out_lines[i]
  }
}
`;

export interface FastAvrCompileOptions {
  board: FastAvrBoardConfig;
  guestSketchDir: string;
  buildPath: string;
  jobs: number;
  verbose?: boolean;
  /** Full `arduino-cli` compile script to run as fallback on flash overflow or missing tools. */
  fallbackScript: string;
}

/**
 * Generates a single self-contained bash script that compiles and links an
 * Arduino AVR sketch directly using `avr-g++`, `avr-gcc`, `avr-ar`, `avr-objcopy`,
 * and `avr-size`, falling back to `arduino-cli` only if the toolchain layout is
 * unexpected or non-LTO flash exceeds the board's flash limit.
 */
export function buildFastAvrCompileScript(opts: FastAvrCompileOptions): string {
  const { board, guestSketchDir, buildPath, jobs, verbose, fallbackScript } = opts;
  const cacheRoot = `/var/cache/embed-ide/avr-fast/${board.slug}`;
  const sketchName = guestSketchDir.replace(/\/+$/, "").split("/").at(-1) || "sketch";
  const coreCacheDir = board.coreCacheSlug
    ? `/opt/toolchains/core-cache/${board.coreCacheSlug}`
    : "";

  return `
set -eu
export PATH="/opt/toolchains/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export NO_COLOR=1

run_fallback() {
${fallbackScript}
}

AVR_BIN=$(echo /opt/toolchains/arduino15/packages/arduino/tools/avr-gcc/*/bin | awk '{print $1}')
AVR_HW=$(echo /opt/toolchains/arduino15/packages/arduino/hardware/avr/* | awk '{print $1}')
if [ ! -x "$AVR_BIN/avr-g++" ] || [ ! -d "$AVR_HW/cores/arduino" ]; then
  run_fallback
  exit $?
fi

SKETCH_DIR=${shellQuote(guestSketchDir)}
if [ ! -d "$SKETCH_DIR" ]; then
  run_fallback
  exit $?
fi
BUILD_PATH=${shellQuote(buildPath)}
SKETCH_NAME=${shellQuote(sketchName)}
CACHE_ROOT=${shellQuote(cacheRoot)}
JOBS=${Math.max(1, jobs)}
VERBOSE=${verbose ? "1" : "0"}

CORE_INC="$AVR_HW/cores/arduino"
VAR_INC="$AVR_HW/variants/${board.variant}"
MCU=${shellQuote(board.mcu)}
F_CPU=${shellQuote(board.fCpu)}
BOARD_MACRO=${shellQuote(board.boardMacro)}
MAX_FLASH=${board.maxFlashBytes}
MAX_RAM=${board.maxRamBytes}

mkdir -p "$BUILD_PATH/sketch" "$CACHE_ROOT/libs" "$CACHE_ROOT/meta"

# 1. Collect .ino/.pde files (matching directory name first, then sorted)
INO_FILES=()
MAIN_INO="$SKETCH_DIR/$SKETCH_NAME.ino"
if [ -f "$MAIN_INO" ]; then
  INO_FILES+=("$MAIN_INO")
fi
while IFS= read -r f; do
  [ -n "$f" ] || continue
  [ "$f" = "$MAIN_INO" ] && continue
  INO_FILES+=("$f")
done < <(find "$SKETCH_DIR" -maxdepth 1 -type f \\( -name '*.ino' -o -name '*.pde' \\) 2>/dev/null | LC_ALL=C sort)

if [ \${#INO_FILES[@]} -eq 0 ]; then
  run_fallback
  exit $?
fi

# 2. Preprocess .ino -> .ino.cpp (keep mtime intact if unchanged)
SKETCH_CPP="$BUILD_PATH/sketch/$SKETCH_NAME.ino.cpp"
SKETCH_CPP_NEW="$SKETCH_CPP.tmp"
PREPROC_AWK="$BUILD_PATH/.ino_preproc.awk"
cat > "$PREPROC_AWK" <<'AWK_EOF'
${INO_PREPROCESS_AWK}
AWK_EOF
awk -f "$PREPROC_AWK" "\${INO_FILES[@]}" > "$SKETCH_CPP_NEW"
if [ -f "$SKETCH_CPP" ] && cmp -s "$SKETCH_CPP_NEW" "$SKETCH_CPP"; then
  rm -f "$SKETCH_CPP_NEW"
else
  mv -f "$SKETCH_CPP_NEW" "$SKETCH_CPP"
fi

# 3. Discover libraries recursively from #include directives
DISCOVER_DIR="$BUILD_PATH/.discover"
rm -rf "$DISCOVER_DIR"
mkdir -p "$DISCOVER_DIR"

# Index available libraries: /workspace/libraries takes precedence over AVR platform libraries.
# Format: <header_rel_or_base>\t<lib_dir>\t<src_root>\t<is_modern>
INDEX_FILE="$DISCOVER_DIR/lib_index.tsv"
: > "$INDEX_FILE"
for lib_root in /workspace/libraries "$AVR_HW/libraries"; do
  [ -d "$lib_root" ] || continue
  for lib_dir in "$lib_root"/*; do
    [ -d "$lib_dir" ] || continue
    base_dir="\${lib_dir##*/}"
    case "$base_dir" in .*) continue ;; esac
    if [ -d "$lib_dir/src" ]; then
      src_root="$lib_dir/src"
      is_modern=1
    else
      src_root="$lib_dir"
      is_modern=0
    fi
    for h in "$src_root"/*.h "$src_root"/*.hpp; do
      [ -f "$h" ] || continue
      bname="\${h##*/}"
      printf '%s\\t%s\\t%s\\t%s\\n' "$bname" "$lib_dir" "$src_root" "$is_modern" >> "$INDEX_FILE"
    done
    if [ -d "$src_root/utility" ]; then
      for h in "$src_root/utility"/*.h "$src_root/utility"/*.hpp; do
        [ -f "$h" ] || continue
        bname="\${h##*/}"
        printf 'utility/%s\\t%s\\t%s\\t%s\\n' "$bname" "$lib_dir" "$src_root" "$is_modern" >> "$INDEX_FILE"
        printf '%s\\t%s\\t%s\\t%s\\n' "$bname" "$lib_dir" "$src_root" "$is_modern" >> "$INDEX_FILE"
      done
    fi
  done
done

scan_includes() {
  # Extract #include <...> and #include "..." targets from given files
  [ $# -gt 0 ] || return 0
  awk '
    /^[ \t]*#[ \t]*include[ \t]*[<"][^>"]+[>"]/ {
      line = $0
      sub(/^[ \t]*#[ \t]*include[ \t]*[<"]/, "", line)
      sub(/[>"].*$/, "", line)
      gsub(/\\\\/, "/", line)
      if (line != "") print line
    }
  ' "$@" 2>/dev/null || true
}

SKETCH_SCAN_FILES=()
while IFS= read -r f; do
  [ -n "$f" ] || continue
  SKETCH_SCAN_FILES+=("$f")
done < <(find "$SKETCH_DIR" -maxdepth 3 -type f \\( -name '*.ino' -o -name '*.pde' -o -name '*.h' -o -name '*.hpp' -o -name '*.c' -o -name '*.cpp' -o -name '*.cc' \\) 2>/dev/null)

QUEUE_FILE="$DISCOVER_DIR/queue.txt"
SEEN_LIBS_FILE="$DISCOVER_DIR/libs.tsv"
: > "$SEEN_LIBS_FILE"
scan_includes "\${SKETCH_SCAN_FILES[@]}" | sort -u > "$QUEUE_FILE"

while [ -s "$QUEUE_FILE" ]; do
  NEW_LIBS=$(awk -F'\\t' -v idx_file="$INDEX_FILE" -v seen_file="$SEEN_LIBS_FILE" '
    FILENAME == idx_file {
      if (!($1 in hdr_lib)) {
        hdr_lib[$1] = $2
        hdr_src[$1] = $3
        hdr_mod[$1] = $4
      }
      next
    }
    FILENAME == seen_file {
      seen[$1] = 1
      next
    }
    {
      inc = $0
      base = inc
      sub(/^.*\\//, "", base)
      hit = ""
      if (inc in hdr_lib) hit = inc
      else if (base in hdr_lib) hit = base
      if (hit != "") {
        ld = hdr_lib[hit]
        if (!(ld in seen)) {
          seen[ld] = 1
          print ld "\\t" hdr_src[hit] "\\t" hdr_mod[hit]
        }
      }
    }
  ' "$INDEX_FILE" "$SEEN_LIBS_FILE" "$QUEUE_FILE")

  : > "$QUEUE_FILE"
  [ -n "$NEW_LIBS" ] || break
  printf '%s\\n' "$NEW_LIBS" >> "$SEEN_LIBS_FILE"

  # Scan newly discovered libraries for transitive #includes (cached per library dir)
  while IFS=$'\\t' read -r ldir lsrc lmod; do
    [ -n "$lsrc" ] || continue
    lkey="\${ldir#/}"
    lkey="\${lkey//[^a-zA-Z0-9._-]/_}"
    meta_incs="$CACHE_ROOT/meta/$lkey.incs"
    meta_stamp="$CACHE_ROOT/meta/$lkey.mstamp"
    dir_stamp=$(stat -c '%Y:%s' "$ldir" "$lsrc" "$lsrc"/*.h "$lsrc"/*.hpp "$lsrc"/*.c "$lsrc"/*.cpp 2>/dev/null | cksum)
    if [ ! -f "$meta_incs" ] || [ ! -f "$meta_stamp" ] || [ "$(<"$meta_stamp")" != "$dir_stamp" ]; then
      LIB_SCAN_FILES=()
      if [ "$lmod" = "1" ]; then
        while IFS= read -r f; do
          [ -n "$f" ] && LIB_SCAN_FILES+=("$f")
        done < <(find "$lsrc" -maxdepth 2 -type f \\( -name '*.h' -o -name '*.hpp' -o -name '*.c' -o -name '*.cpp' -o -name '*.cc' \\) ! -path '*/examples/*' ! -path '*/extras/*' ! -path '*/tests/*' ! -path '*/test/*' ! -path '*/fontconvert/*' ! -path '*/Fonts/*' 2>/dev/null)
      else
        while IFS= read -r f; do
          [ -n "$f" ] && LIB_SCAN_FILES+=("$f")
        done < <(find "$lsrc" -maxdepth 2 -type f \\( -name '*.h' -o -name '*.hpp' -o -name '*.c' -o -name '*.cpp' -o -name '*.cc' \\) ! -path '*/examples/*' ! -path '*/extras/*' ! -path '*/tests/*' ! -path '*/test/*' ! -path '*/fontconvert/*' ! -path '*/Fonts/*' 2>/dev/null)
      fi
      if [ \${#LIB_SCAN_FILES[@]} -gt 0 ]; then
        scan_includes "\${LIB_SCAN_FILES[@]}" | sort -u > "$meta_incs.tmp"
      else
        : > "$meta_incs.tmp"
      fi
      mv -f "$meta_incs.tmp" "$meta_incs"
      printf '%s' "$dir_stamp" > "$meta_stamp"
    fi
    cat "$meta_incs" >> "$QUEUE_FILE"
  done <<< "$NEW_LIBS"
  if [ -s "$QUEUE_FILE" ]; then
    sort -u "$QUEUE_FILE" -o "$QUEUE_FILE"
  fi
done

# Build include flags and library metadata
INC_FLAGS=(-I"$CORE_INC" -I"$VAR_INC" -I"$SKETCH_DIR")
if [ -d "$SKETCH_DIR/src" ]; then
  INC_FLAGS+=(-I"$SKETCH_DIR/src")
fi
LIB_DIRS=()
LIB_SRCS=()
LIB_MODS=()
while IFS=$'\\t' read -r ldir lsrc lmod; do
  [ -n "$ldir" ] || continue
  LIB_DIRS+=("$ldir")
  LIB_SRCS+=("$lsrc")
  LIB_MODS+=("$lmod")
  INC_FLAGS+=(-I"$lsrc")
  if [ -d "$lsrc/utility" ]; then
    INC_FLAGS+=(-I"$lsrc/utility")
  fi
done < <(LC_ALL=C sort -u "$SEEN_LIBS_FILE")

# Compute a fast combined header stamp for all discovered libraries (top-level + utility headers)
GLOBAL_LIB_STAMP=""
if [ \${#LIB_SRCS[@]} -gt 0 ]; then
  GLOBAL_LIB_STAMP=$(
    for lsrc in "\${LIB_SRCS[@]}"; do
      stat -c '%n:%s:%Y' "$lsrc" "$lsrc"/*.h "$lsrc"/*.hpp "$lsrc/utility"/*.h "$lsrc/utility"/*.hpp 2>/dev/null || true
    done | LC_ALL=C sort | cksum | awk '{print $1 "-" $2}'
  )
fi

COMMON_DEFS=("-mmcu=$MCU" "-DF_CPU=$F_CPU" "-DARDUINO=10607" "-D$BOARD_MACRO" "-DARDUINO_ARCH_AVR")
CFLAGS=(-c -Os -w -std=gnu11 -ffunction-sections -fdata-sections "\${COMMON_DEFS[@]}" "\${INC_FLAGS[@]}")
CXXFLAGS=(-c -Os -w -std=gnu++11 -fpermissive -fno-exceptions -ffunction-sections -fdata-sections -fno-threadsafe-statics -Wno-error=narrowing "\${COMMON_DEFS[@]}" "\${INC_FLAGS[@]}")
SFLAGS=(-c -x assembler-with-cpp "\${COMMON_DEFS[@]}" "\${INC_FLAGS[@]}")

# 4. Compile discovered libraries into shared per-FQBN cache (non-LTO .a per library)
LIB_ARCHIVES=()
COMPILE_HELPER="$BUILD_PATH/.compile_unit.sh"

quote_array() {
  local out="" arg
  for arg in "$@"; do
    out+="$(printf '%q ' "$arg")"
  done
  printf '%s' "$out"
}

export AVR_BIN
export CC_FLAGS_STR="$(quote_array "\${CFLAGS[@]}")"
export CXX_FLAGS_STR="$(quote_array "\${CXXFLAGS[@]}")"
export S_FLAGS_STR="$(quote_array "\${SFLAGS[@]}")"

cat > "$COMPILE_HELPER" <<'HELPER_EOF'
#!/bin/bash
set -eu
src="$1"
obj="$2"
case "$src" in
  *.c) eval "exec \\"\\$AVR_BIN/avr-gcc\\" $CC_FLAGS_STR \\"\\$src\\" -o \\"\\$obj\\"" ;;
  *.cpp|*.cc|*.cxx) eval "exec \\"\\$AVR_BIN/avr-g++\\" $CXX_FLAGS_STR \\"\\$src\\" -o \\"\\$obj\\"" ;;
  *.S|*.s) eval "exec \\"\\$AVR_BIN/avr-gcc\\" $S_FLAGS_STR \\"\\$src\\" -o \\"\\$obj\\"" ;;
esac
HELPER_EOF
chmod +x "$COMPILE_HELPER"

ALL_LIB_PAIRS="$BUILD_PATH/.all_lib_pairs.txt"
: > "$ALL_LIB_PAIRS"
PENDING_LIB_CACHES=()
PENDING_LIB_STAMPS=()

for i in "\${!LIB_DIRS[@]}"; do
  ldir="\${LIB_DIRS[$i]}"
  lsrc="\${LIB_SRCS[$i]}"
  lmod="\${LIB_MODS[$i]}"

  # Find library source files
  SRCS=()
  if [ "$lmod" = "1" ]; then
    while IFS= read -r f; do
      [ -n "$f" ] && SRCS+=("$f")
    done < <(find "$lsrc" -type f \\( -name '*.c' -o -name '*.cpp' -o -name '*.cc' -o -name '*.cxx' -o -name '*.S' \\) ! -path '*/examples/*' ! -path '*/extras/*' ! -path '*/tests/*' ! -path '*/test/*' ! -path '*/fontconvert/*' 2>/dev/null | LC_ALL=C sort)
  else
    while IFS= read -r f; do
      [ -n "$f" ] && SRCS+=("$f")
    done < <(find "$lsrc" -maxdepth 1 -type f \\( -name '*.c' -o -name '*.cpp' -o -name '*.cc' -o -name '*.cxx' -o -name '*.S' \\) 2>/dev/null | LC_ALL=C sort)
    if [ -d "$lsrc/utility" ]; then
      while IFS= read -r f; do
        [ -n "$f" ] && SRCS+=("$f")
      done < <(find "$lsrc/utility" -maxdepth 1 -type f \\( -name '*.c' -o -name '*.cpp' -o -name '*.cc' -o -name '*.cxx' -o -name '*.S' \\) 2>/dev/null | LC_ALL=C sort)
    fi
  fi

  [ \${#SRCS[@]} -gt 0 ] || continue

  lib_key="\${ldir#/}"
  lib_key="\${lib_key//[^a-zA-Z0-9._-]/_}"
  lib_cache="$CACHE_ROOT/libs/$lib_key"
  lib_a="$lib_cache/lib.a"
  lib_stamp_file="$lib_cache/stamp"

  src_stamp=$(stat -c '%n:%s:%Y' "\${SRCS[@]}" 2>/dev/null | cksum)
  cur_stamp="$src_stamp:$GLOBAL_LIB_STAMP"

  if [ -f "$lib_a" ] && [ -f "$lib_stamp_file" ] && [ "$(<"$lib_stamp_file")" = "$cur_stamp" ]; then
    [ "$VERBOSE" = "1" ] && printf 'Using cached library: %s\\n' "\${ldir##*/}"
    LIB_ARCHIVES+=("$lib_a")
    continue
  fi

  [ "$VERBOSE" = "1" ] && printf 'Compiling library: %s (%d files)\\n' "\${ldir##*/}" "\${#SRCS[@]}"
  rm -rf "$lib_cache"
  mkdir -p "$lib_cache"
  idx=0
  for s in "\${SRCS[@]}"; do
    idx=$((idx + 1))
    obj="$lib_cache/u_\${idx}.o"
    printf '%s\\0%s\\0' "$s" "$obj" >> "$ALL_LIB_PAIRS"
  done
  PENDING_LIB_CACHES+=("$lib_cache")
  PENDING_LIB_STAMPS+=("$cur_stamp")
  LIB_ARCHIVES+=("$lib_a")
done

if [ -s "$ALL_LIB_PAIRS" ]; then
  xargs -0 -P "$JOBS" -n 2 "$COMPILE_HELPER" < "$ALL_LIB_PAIRS"
  for i in "\${!PENDING_LIB_CACHES[@]}"; do
    lib_cache="\${PENDING_LIB_CACHES[$i]}"
    cur_stamp="\${PENDING_LIB_STAMPS[$i]}"
    "$AVR_BIN/avr-ar" rcs "$lib_cache/lib.a.tmp" "$lib_cache"/u_*.o
    mv -f "$lib_cache/lib.a.tmp" "$lib_cache/lib.a"
    printf '%s' "$cur_stamp" > "$lib_cache/stamp"
  done
fi
rm -f "$ALL_LIB_PAIRS"

# 5. Compile sketch sources
SKETCH_SRCS=("$SKETCH_CPP")
while IFS= read -r f; do
  [ -n "$f" ] && SKETCH_SRCS+=("$f")
done < <(find "$SKETCH_DIR" -maxdepth 1 -type f \\( -name '*.c' -o -name '*.cpp' -o -name '*.cc' -o -name '*.S' \\) 2>/dev/null | LC_ALL=C sort)
if [ -d "$SKETCH_DIR/src" ]; then
  while IFS= read -r f; do
    [ -n "$f" ] && SKETCH_SRCS+=("$f")
  done < <(find "$SKETCH_DIR/src" -type f \\( -name '*.c' -o -name '*.cpp' -o -name '*.cc' -o -name '*.S' \\) 2>/dev/null | LC_ALL=C sort)
fi

SKETCH_HDR_STAMP=$(find "$SKETCH_DIR" -maxdepth 3 -type f \\( -name '*.h' -o -name '*.hpp' \\) 2>/dev/null | LC_ALL=C sort | xargs -r stat -c '%n:%s:%Y' 2>/dev/null | cksum | awk '{print $1 "-" $2}')
SKETCH_DEPS_STAMP="$SKETCH_HDR_STAMP:$GLOBAL_LIB_STAMP"
SKETCH_STAMP_FILE="$BUILD_PATH/sketch/.deps_stamp"
FORCE_SKETCH_REBUILD=0
if [ ! -f "$SKETCH_STAMP_FILE" ] || [ "$(cat "$SKETCH_STAMP_FILE")" != "$SKETCH_DEPS_STAMP" ]; then
  FORCE_SKETCH_REBUILD=1
fi

SKETCH_OBJS=()
SKETCH_PAIRS="$BUILD_PATH/sketch/.pairs.txt"
: > "$SKETCH_PAIRS"
sidx=0
for s in "\${SKETCH_SRCS[@]}"; do
  sidx=$((sidx + 1))
  obj="$BUILD_PATH/sketch/s_\${sidx}.o"
  SKETCH_OBJS+=("$obj")
  if [ "$FORCE_SKETCH_REBUILD" = "1" ] || [ ! -f "$obj" ] || [ "$s" -nt "$obj" ]; then
    printf '%s\\0%s\\0' "$s" "$obj" >> "$SKETCH_PAIRS"
  fi
done

if [ -s "$SKETCH_PAIRS" ]; then
  [ "$VERBOSE" = "1" ] && printf 'Compiling sketch...\\n'
  xargs -0 -P "$JOBS" -n 2 "$COMPILE_HELPER" < "$SKETCH_PAIRS"
fi
rm -f "$SKETCH_PAIRS"
printf '%s' "$SKETCH_DEPS_STAMP" > "$SKETCH_STAMP_FILE"

# 6. Resolve core archive (prefer non-LTO core.a for ~0.3s links, else hybrid slim-LTO core.a)
CORE_A=""
USE_LTO=0
IMAGE_CORE_CACHE=${shellQuote(coreCacheDir)}
if [ -n "$IMAGE_CORE_CACHE" ] && [ -f "$IMAGE_CORE_CACHE/core-nolto.a" ]; then
  CORE_A="$IMAGE_CORE_CACHE/core-nolto.a"
elif [ -f "$CACHE_ROOT/core.a" ]; then
  CORE_A="$CACHE_ROOT/core.a"
elif [ -n "$IMAGE_CORE_CACHE" ] && [ -f "$IMAGE_CORE_CACHE/core/core.a" ]; then
  CORE_A="$IMAGE_CORE_CACHE/core/core.a"
  USE_LTO=1
else
  # No precompiled core for this board (e.g. Nano first time): build non-LTO core.a once in OPFS cache
  printf '%s\\n' ${shellQuote(`[embed-ide] Building cached core for ${board.fqbn}...`)}
  CORE_BUILD_DIR="$CACHE_ROOT/core-build"
  rm -rf "$CORE_BUILD_DIR"
  mkdir -p "$CORE_BUILD_DIR"
  CORE_PAIRS="$CORE_BUILD_DIR/pairs.txt"
  : > "$CORE_PAIRS"
  CORE_OBJS=()
  cidx=0
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    cidx=$((cidx + 1))
    obj="$CORE_BUILD_DIR/c_\${cidx}.o"
    CORE_OBJS+=("$obj")
    printf '%s\\0%s\\0' "$f" "$obj" >> "$CORE_PAIRS"
  done < <(find "$CORE_INC" -maxdepth 2 -type f \\( -name '*.c' -o -name '*.cpp' -o -name '*.S' \\) 2>/dev/null | LC_ALL=C sort)
  xargs -0 -P "$JOBS" -n 2 "$COMPILE_HELPER" < "$CORE_PAIRS"
  "$AVR_BIN/avr-ar" rcs "$CACHE_ROOT/core.a.tmp" "\${CORE_OBJS[@]}"
  mv -f "$CACHE_ROOT/core.a.tmp" "$CACHE_ROOT/core.a"
  rm -rf "$CORE_BUILD_DIR"
  CORE_A="$CACHE_ROOT/core.a"
fi

# 7. Link
[ "$VERBOSE" = "1" ] && printf 'Linking everything together (lto=%d)...\\n' "$USE_LTO"
ELF="$BUILD_PATH/$SKETCH_NAME.ino.elf"
HEX="$BUILD_PATH/$SKETCH_NAME.ino.hex"
LINK_ERR="$BUILD_PATH/.link.err"
LINK_ARGS=(-w -Os -Wl,--gc-sections "-mmcu=$MCU" -o "$ELF" "\${SKETCH_OBJS[@]}")
if [ "$USE_LTO" = "1" ]; then
  LINK_ARGS=(-w -Os -flto -fuse-linker-plugin -Wl,--gc-sections "-mmcu=$MCU" -o "$ELF" "\${SKETCH_OBJS[@]}")
fi
if [ \${#LIB_ARCHIVES[@]} -gt 0 ]; then
  LINK_ARGS+=(-Wl,--start-group "\${LIB_ARCHIVES[@]}" -Wl,--end-group)
fi
LINK_ARGS+=("$CORE_A" -lm)

if ! "$AVR_BIN/avr-gcc" "\${LINK_ARGS[@]}" 2>"$LINK_ERR"; then
  if grep -q "overflowed" "$LINK_ERR" 2>/dev/null; then
    printf '[embed-ide] Sketch exceeds flash without LTO; retrying with full LTO...\\n'
    rm -f "$LINK_ERR"
    run_fallback
    exit $?
  fi
  cat "$LINK_ERR" >&2
  rm -f "$LINK_ERR"
  exit 1
fi
rm -f "$LINK_ERR"

# 8. Generate .hex and print Arduino-compatible memory usage
SIZE_OUT=$("$AVR_BIN/avr-size" -A "$ELF")
FLASH_BYTES=$(printf '%s\\n' "$SIZE_OUT" | awk '/^\\.(text|data|bootloader)[ \\t]/ { s += $2 } END { print s + 0 }')
RAM_BYTES=$(printf '%s\\n' "$SIZE_OUT" | awk '/^\\.(data|bss|noinit)[ \\t]/ { s += $2 } END { print s + 0 }')

if [ "$FLASH_BYTES" -gt "$MAX_FLASH" ]; then
  printf '[embed-ide] Sketch uses %d bytes without LTO (max %d); retrying with full LTO...\\n' "$FLASH_BYTES" "$MAX_FLASH"
  run_fallback
  exit $?
fi

"$AVR_BIN/avr-objcopy" -O ihex -R .eeprom "$ELF" "$HEX"

FLASH_PCT=$((FLASH_BYTES * 100 / MAX_FLASH))
RAM_PCT=$((RAM_BYTES * 100 / MAX_RAM))
RAM_REM=$((MAX_RAM - RAM_BYTES))
printf 'Sketch uses %d bytes (%d%%) of program storage space. Maximum is %d bytes.\\n' "$FLASH_BYTES" "$FLASH_PCT" "$MAX_FLASH"
printf 'Global variables use %d bytes (%d%%) of dynamic memory, leaving %d bytes for local variables. Maximum is %d bytes.\\n' "$RAM_BYTES" "$RAM_PCT" "$RAM_REM" "$MAX_RAM"
`;
}

/**
 * Background low-priority script that converts the image's precompiled slim-LTO
 * core objects into a reusable non-LTO `core.a` in OPFS so subsequent builds
 * link in ~0.3s instead of ~3.0s.
 */
export function buildCoreNoltoWarmupScript(board: FastAvrBoardConfig): string | null {
  if (!board.coreCacheSlug) return null;
  const cacheRoot = `/var/cache/embed-ide/avr-fast/${board.slug}`;
  const coreCacheDir = `/opt/toolchains/core-cache/${board.coreCacheSlug}/core`;
  return `
set -eu
CACHE_ROOT=${shellQuote(cacheRoot)}
TARGET="$CACHE_ROOT/core.a"
[ -f "$TARGET" ] && exit 0
IMAGE_NOLTO=${shellQuote(`/opt/toolchains/core-cache/${board.coreCacheSlug}/core-nolto.a`)}
[ -f "$IMAGE_NOLTO" ] && exit 0
CORE_CACHE=${shellQuote(coreCacheDir)}
[ -d "$CORE_CACHE" ] || exit 0
AVR_BIN=$(echo /opt/toolchains/arduino15/packages/arduino/tools/avr-gcc/*/bin | awk '{print $1}')
[ -x "$AVR_BIN/avr-gcc" ] || exit 0

mkdir -p "$CACHE_ROOT"
LOCK="$CACHE_ROOT/.core-warmup.lock"
mkdir "$LOCK" 2>/dev/null || exit 0
trap 'rmdir "$LOCK" 2>/dev/null || true; rm -rf "$WORK" 2>/dev/null || true' EXIT

WORK="$CACHE_ROOT/.core-warmup-work"
rm -rf "$WORK"
mkdir -p "$WORK"
for f in "$CORE_CACHE"/*.o; do
  [ -f "$f" ] || continue
  base=$(basename "$f")
  nice -n 19 "$AVR_BIN/avr-gcc" -r -nostdlib -Os -flto -fuse-linker-plugin -ffunction-sections -fdata-sections -mmcu=${shellQuote(board.mcu)} "$f" -o "$WORK/$base"
done
nice -n 19 "$AVR_BIN/avr-ar" rcs "$TARGET.tmp" "$WORK"/*.o
mv -f "$TARGET.tmp" "$TARGET"
`;
}
