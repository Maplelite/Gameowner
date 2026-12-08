#!/usr/bin/env bash
# Apply our small patch to the pinned wasm client before building it.
#
# The client is vendored from an upstream commit, so our edits cannot live in
# its repository. This script re-applies them idempotently; run it before
# `web-client/scripts/build_wasm.sh`.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/web-client/src/client"

python3 - "$SRC" <<'PY'
import pathlib
import sys

src = pathlib.Path(sys.argv[1])
applied = []

EM_INC = "#ifdef MS_PLATFORM_WASM\n#include <emscripten.h>\n#endif\n"

def edit(name, path, marker, old, new):
    p = src / path
    text = p.read_text()
    if marker in text:
        return
    if old not in text:
        sys.exit(f"patch-client: anchor missing in {path}")
    p.write_text(text.replace(old, new, 1))
    applied.append(name)

# Emscripten headers for the files that now talk to the page.
for path in ("IO/UITypes/UIItemInventory.cpp", "IO/UITypes/UISkillBook.cpp", "IO/UIStateGame.cpp"):
    p = src / path
    text = p.read_text()
    if "#include <emscripten.h>" not in text:
        lines = text.split("\n")
        for i, line in enumerate(lines):
            if line.startswith("#include"):
                lines.insert(i, EM_INC.rstrip("\n"))
                break
        p.write_text("\n".join(lines))
        applied.append(f"include {path}")

# Dragging an item out of the inventory tells the page what is being carried.
edit("item drag", "IO/UITypes/UIItemInventory.cpp", "window.mapleDrag.kind = 2",
"""                UI::get().drag_icon(icon);
""",
"""                UI::get().drag_icon(icon);
#ifdef MS_PLATFORM_WASM
                // Publish the drag so the mobile shell can accept it on a pad.
                EM_ASM({
                    window.mapleDrag = {};
                    window.mapleDrag.kind = 2;
                    window.mapleDrag.id = $0;
                }, inventory.get_item_id(tab, slot));
#endif
""")

# Same for a skill dragged out of the skill book.
edit("skill drag", "IO/UITypes/UISkillBook.cpp", "window.mapleDrag.kind = 1",
"""                                UI::get().drag_icon(icon);
""",
"""                                UI::get().drag_icon(icon);
#ifdef MS_PLATFORM_WASM
                                // Publish the drag so the mobile shell can accept it on a pad.
                                EM_ASM({
                                    window.mapleDrag = {};
                                    window.mapleDrag.kind = 1;
                                    window.mapleDrag.id = $0;
                                }, skill_id);
#endif
""")

# And clear it whenever the client finishes a drag itself.
p = src / "IO/UIStateGame.cpp"
text = p.read_text()
if "window.mapleDrag = null" not in text:
    for indent in ("                ", "            "):
        text = text.replace(
            f"{indent}draggedicon->reset();\n{indent}draggedicon = {{}};\n",
            f"{indent}draggedicon->reset();\n{indent}draggedicon = {{}};\n"
            f"#ifdef MS_PLATFORM_WASM\n{indent}EM_ASM({{ window.mapleDrag = null; }});\n#endif\n",
        )
    p.write_text(text)
    applied.append("clear drag")

# GLFW keycode -> keymap slot, for binding a key from JavaScript.
edit("key index", "IO/Keyboard.cpp", "int32_t maple_key_index",
"""    void Keyboard::assign(uint8_t key, uint8_t tid, int32_t action)""",
"""    int32_t maple_key_index(int32_t keycode)
    {
        for (uint8_t i = 0; i < 90; ++i)
        {
            if (Keytable[i] == keycode)
            {
                return static_cast<int32_t>(i);
            }
        }
        return -1;
    }

    void Keyboard::assign(uint8_t key, uint8_t tid, int32_t action)""")

# Hooks the mobile shell calls: bind a key to a dropped skill/item, cancel a drag.
p = src / "IO/UI.cpp"
text = p.read_text()
if "mobile_bind_key" not in text:
    text = text.replace("namespace jrc\n{\n", "namespace jrc\n{\n    int32_t maple_key_index(int32_t keycode);\n\n", 1)
    text += """
#ifdef MS_PLATFORM_WASM
namespace jrc
{
    extern "C" EMSCRIPTEN_KEEPALIVE void mobile_bind_key(int32_t keycode, int32_t type, int32_t action)
    {
        int32_t index = maple_key_index(keycode);
        if (index >= 0)
        {
            UI::get().get_keyboard().assign(static_cast<uint8_t>(index), static_cast<uint8_t>(type), action);
        }
    }

    extern "C" EMSCRIPTEN_KEEPALIVE void mobile_cancel_drag()
    {
        UI::get().cancel_drag();
    }
}
#endif
"""
    p.write_text(text)
    applied.append("js hooks")

print("client: " + ("applied " + ", ".join(applied) if applied else "patch already applied"))
PY
