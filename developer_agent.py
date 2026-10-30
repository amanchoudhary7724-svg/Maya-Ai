"""LIA Developer persona — chat agent with repo skills and Apper tools.
Usage: set GROQ_API_KEY, then:  python developer_agent.py "your question"
Persona: personas/Developer.txt. Skills: every *.md in skills/, appended to the
system prompt in filename order. Apper: apps are built/edited through the Apper
MCP connector (apper_mcp.py); without a connected account it falls back to a
plain chat answer.
"""
import glob, json, os, sys, urllib.request

BASE = os.path.dirname(os.path.abspath(__file__))
GROQ_MODEL = "llama-3.3-70b-versatile"
MAX_TOOL_STEPS = 12


def _read(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read().strip()
    except FileNotFoundError:
        return ""


def load_system_prompt():
    parts = [_read(os.path.join(BASE, "personas", "Developer.txt"))]
    for path in sorted(glob.glob(os.path.join(BASE, "skills", "*.md"))):
        name = os.path.splitext(os.path.basename(path))[0]
        parts.append(f"# Skill: {name}\n\n{_read(path)}")
    return "\n\n".join(p for p in parts if p)


SYSTEM_PROMPT = load_system_prompt()


def groq(messages, tools=None):
    key = os.environ.get("GROQ_API_KEY")
    if not key:
        sys.exit("Set GROQ_API_KEY first")
    payload = {"model": GROQ_MODEL, "messages": messages}
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"
    req = urllib.request.Request(
        "https://api.groq.com/openai/v1/chat/completions",
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)["choices"][0]["message"]


def open_apper():
    """Connected ApperMCP, or None when the account/connector is unavailable."""
    try:
        from apper_mcp import ApperMCP

        return ApperMCP()
    except (SystemExit, Exception) as e:  # noqa: BLE001 - chat must still work
        print(f"[apper] off: {e}", file=sys.stderr)
        return None


def ask(user_msg, history=None):
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    messages += history or []
    messages.append({"role": "user", "content": user_msg})

    apper = open_apper()
    tools = None
    if apper:
        tools = []
        for t in apper.list_tools():
            schema = dict(t.get("inputSchema") or {"type": "object", "properties": {}})
            schema.pop("$schema", None)  # Groq rejects unknown JSON-Schema keys
            tools.append({"type": "function", "function": {
                "name": t["name"],
                "description": t.get("description", ""),
                "parameters": schema,
            }})
        tools = tools or None

    for _ in range(MAX_TOOL_STEPS):
        message = groq(messages, tools)
        calls = message.get("tool_calls") or []
        if not calls:
            return message.get("content") or ""
        messages.append({"role": "assistant", "content": message.get("content") or "", "tool_calls": calls})
        for call in calls:
            name = call["function"]["name"]
            try:
                args = json.loads(call["function"].get("arguments") or "{}")
            except ValueError:
                args = {}
            print(f"[apper] {name}({json.dumps(args)[:120]})", file=sys.stderr)
            try:
                result = apper.call_tool(name, args) if apper else "Apper connect nahi hai."
            except Exception as e:  # noqa: BLE001 - a failed tool must not kill the turn
                result = f"Tool {name} fail hui: {e}"
            messages.append({"role": "tool", "tool_call_id": call["id"], "content": result})
    return "Tool steps ki limit khatam ho gayi — kaam adhoora hai."


if __name__ == "__main__":
    print(ask(sys.argv[1] if len(sys.argv) > 1 else input("> ")))
