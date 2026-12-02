"""MAYA Developer persona — chat agent with repo skills.
Usage: set NVIDIA_API_KEY, then:  python developer_agent.py "your question"
Persona: personas/Developer.txt. Skills: every *.md in skills/ (recursive), appended to the
system prompt in filename order.
"""
import glob, json, os, sys, urllib.request
from pathlib import Path

BASE = os.path.dirname(os.path.abspath(__file__))
NVIDIA_HEAVY_MODEL = "nvidia/nemotron-4-340b-instruct"   # complex tasks
NVIDIA_LIGHT_MODEL = "nvidia/nemotron-mini-4b-instruct"  # normal/simple tasks
MAX_TOOL_STEPS = 12


def _load_env():
    """Read .env (if present) into os.environ without overwriting existing vars."""
    env_path = os.path.join(BASE, ".env")
    if not os.path.exists(env_path):
        return
    with open(env_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value


_load_env()


def _read(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read().strip()
    except FileNotFoundError:
        return ""


def load_system_prompt():
    parts = [_read(os.path.join(BASE, "personas", "Developer.txt"))]
    for path in sorted(glob.glob(os.path.join(BASE, "skills", "**", "*.md"), recursive=True)):
        name = os.path.splitext(os.path.basename(path))[0]
        parts.append(f"# Skill: {name}\n\n{_read(path)}")
    return "\n\n".join(p for p in parts if p)


SYSTEM_PROMPT = load_system_prompt()


def _is_complex(msg):
    """Heuristic: route to heavy model for coding/analysis/long tasks."""
    heavy_keywords = ("code", "fix", "debug", "implement", "refactor", "analyze",
                      "explain", "write", "create", "script", "function", "class",
                      "error", "bug", "optimize", "review", "architecture", "design")
    text = msg.lower()
    return any(k in text for k in heavy_keywords) or len(text) > 200


def nvidia(messages, tools=None, model=None):
    key = os.environ.get("NVIDIA_API_KEY")
    if not key:
        sys.exit("Set NVIDIA_API_KEY first (in .env or environment)")
    payload = {"model": model or NVIDIA_HEAVY_MODEL, "messages": messages}
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"
    req = urllib.request.Request(
        "https://integrate.api.nvidia.com/v1/chat/completions",
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)["choices"][0]["message"]


def ask(user_msg, history=None, tools=None, model=None):
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    messages += history or []
    messages.append({"role": "user", "content": user_msg})

    # Auto-select model: heavy for complex tasks, light for normal tasks
    if model is None:
        model = NVIDIA_HEAVY_MODEL if _is_complex(user_msg) else NVIDIA_LIGHT_MODEL

    for _ in range(MAX_TOOL_STEPS):
        message = nvidia(messages, tools, model=model)
        calls = message.get("tool_calls") or []
        if not calls:
            return message.get("content") or ""
        # Execute tool calls and feed results back
        messages.append(message)
        for call in calls:
            fn = call["function"]
            name = fn["name"]
            args = json.loads(fn.get("arguments") or "{}")
            # Placeholder: actual tool implementations go here
            result = f"Tool '{name}' is not implemented yet."
            messages.append({
                "role": "tool",
                "tool_call_id": call["id"],
                "content": result,
            })
    return "Tool steps ki limit khatam ho gayi — kaam adhoora hai."


if __name__ == "__main__":
    print(ask(sys.argv[1] if len(sys.argv) > 1 else input("> ")))
