import { executeWithFailover, type LegacyChatOptions } from "./aiRouter";
import {
  executeSelfModifyCall,
  executeAdvancedMutationCall,
  getGeminiApiKey,
  PHONE_AGENT_TOOLS,
  type ChatHistoryMessage,
} from "./geminiService";
import { buildSystemInstruction, getCurrentMode } from "./relationshipService";
import { saveAndOpenGeneratedWebsite } from "./nativeBridge";
import type { ChatMessage, ToolDefinition } from "./aiProviderService";

function convertGoogleToolsToOpenAI(googleTools: any[]): ToolDefinition[] {
  return googleTools.flatMap((tool) => {
    if (tool.functionDeclarations) {
      return tool.functionDeclarations.map((fd: any) => ({
        type: "function" as const,
        function: {
          name: fd.name,
          description: fd.description,
          parameters: fd.parameters,
        },
      }));
    }
    return {
      type: "function" as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    };
  });
}

export interface LegacyChatOptionsExtended {
  prompt: string;
  history: ChatHistoryMessage[];
  onDelta?: (accumulated: string) => void;
  model?: string;
  maxOutputTokens?: number;
  temperature?: number;
}

export async function legacyChatWithFailover(options: LegacyChatOptionsExtended): Promise<string> {
  const messages: ChatMessage[] = [
    { role: "system", content: buildSystemInstruction(getCurrentMode()) },
  ];

  for (const msg of options.history.slice(-8)) {
    messages.push({
      role: msg.sender === "user" ? "user" : "assistant",
      content: msg.text,
    });
  }

  messages.push({ role: "user", content: options.prompt });
  const tools = convertGoogleToolsToOpenAI(PHONE_AGENT_TOOLS);
  const response = await executeWithFailover(messages, tools, options.onDelta, options);

  if (response.toolCalls && response.toolCalls.length > 0) {
    let result = response.text;
    for (const call of response.toolCalls) {
      if (call.function.name === "self_modify") {
        const args = JSON.parse(call.function.arguments);
        const confirmation = await executeSelfModifyCall({ args });
        result += `\n${confirmation}`;
      }
      if (call.function.name === "advanced_self_modify") {
        const args = JSON.parse(call.function.arguments);
        const confirmation = await executeAdvancedMutationCall({ args });
        result += `\\n${confirmation}`;
      }
      if (call.function.name === "build_website") {
        const args = JSON.parse(call.function.arguments);
        const topic = args.topic || "";
        const apiKey = getGeminiApiKey();
        if (!apiKey) {
          result += "\nGemini API key nahi hai. Settings (⚙️) me jaake key add karein.";
          continue;
        }
        const { generateAnimatedWebsite } = await import("./devAgentService");
        try {
          const html = await generateAnimatedWebsite(apiKey, topic);
          const saved = await saveAndOpenGeneratedWebsite(html);
          result += `\n${saved.success ? "Website ban kar khol di hai." : "Website banane mein dikkat aayi."}`;
        } catch (error) {
          result += `\nWebsite bana na sambhav nahi hua: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    }
    return result;
  }

  return response.text || "Ugh, fine. I have nothing to say.";
}

