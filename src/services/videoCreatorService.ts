import { getMayaResponseStream } from "./geminiService";

export interface VideoMetadata {
  title: string;
  description: string;
  tags: string[];
  script: string;
  narration: string;
  durationEstimate: number;
}

export interface VideoContent {
  title: string;
  description: string;
  tags: string[];
  script: string;
  narration: string;
  durationEstimate: number;
  hashtags: string[];
}

/**
 * Generates complete video content (metadata + script + narration) for a given topic.
 * Uses Gemini to generate all components optimized for YouTube Shorts or Long-form.
 */
export async function generateVideoContent(
  topic: string,
  format: "shorts" | "long" = "shorts"
): Promise<VideoContent> {
  const formatInstruction = format === "shorts" 
    ? "Create a YouTube Short (under 60 seconds, vertical format, catchy hook in first 3 seconds)."
    : "Create a standard YouTube video (3-10 minutes, landscape format, detailed explanation).";

  const prompt = `
You are a professional YouTube content creator. Create a complete video package for the topic: "${topic}".

${formatInstruction}

Return a JSON object with EXACTLY these fields:
{
  "title": "Catchy, SEO-optimized title (max 100 chars). Include #shorts hashtag if Shorts.",
  "description": "SEO-optimized description with keywords, hashtags, and call-to-action.",
  "tags": ["tag1", "tag2", "tag3", "tag4", "tag5"],
  "script": "Complete video script with visual cues [VISUAL: ...] and audio narration [AUDIO: ...]",
  "narration": "Natural, conversational narration text for TTS (Hinglish, conversational tone)",
  "durationEstimate": 45,
  "hashtags": ["#shorts", "#topic", "#hashtag1", "#hashtag2"]
}

Requirements:
- Title: Catchy, click-worthy, SEO-optimized (include #shorts if Shorts format)
- Description: SEO-optimized with keywords, timestamps placeholder, hashtags, CTA
- Tags: 5-8 relevant tags for YouTube algorithm
- Script: Include [VISUAL: ...] for visual cues and [AUDIO: ...] for narration segments
- Narration: Natural Hinglish, conversational, ready for TTS (under 160 chars per segment for Shorts)
- Duration: Estimated seconds (under 60 for Shorts, 180-600 for long)
- Hashtags: 5-10 relevant hashtags including #shorts if applicable

Topic: "${topic}"
Format: ${format}

Return ONLY the JSON object, no markdown, no extra text.
`;

  try {
    const response = await getMayaResponseStream(prompt, [], (delta) => {});
    
    // Extract JSON from response
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("Failed to parse video content from Gemini response");
    }
    
    const parsed = JSON.parse(jsonMatch[0]);
    
    // Validate required fields
    const required = ["title", "description", "tags", "script", "narration", "durationEstimate", "hashtags"];
    for (const field of required) {
      if (!parsed[field]) {
        throw new Error(`Missing required field: ${field}`);
      }
    }
    
    // Ensure arrays
    if (!Array.isArray(parsed.tags)) parsed.tags = [];
    if (!Array.isArray(parsed.hashtags)) parsed.hashtags = [];
    
    return {
      title: parsed.title,
      description: parsed.description,
      tags: parsed.tags,
      script: parsed.script,
      narration: parsed.narration,
      durationEstimate: typeof parsed.durationEstimate === "number" ? parsed.durationEstimate : 45,
      hashtags: parsed.hashtags,
    };
  } catch (error) {
    console.error("Video content generation failed:", error);
    // Fallback content
    return createFallbackContent(topic, format);
  }
}

/**
 * Fallback content when AI generation fails
 */
function createFallbackContent(topic: string, format: "shorts" | "long"): VideoContent {
  const isShorts = format === "shorts";
  const baseTags = topic.toLowerCase().split(/\s+/).filter(w => w.length > 2).slice(0, 5);
  const hashtags = ["#shorts", ...baseTags.map(t => `#${t}`)].slice(0, 10);
  
  return {
    title: `${topic} ${isShorts ? "#shorts" : ""}`.slice(0, 100),
    description: `Watch this ${isShorts ? "Short" : "video"} about ${topic}! ${hashtags.join(" ")}`,
    tags: baseTags,
    script: `[VISUAL: Intro shot of ${topic}]\n[AUDIO: Welcome! Today we're talking about ${topic}.]\n[VISUAL: Key points visual]\n[AUDIO: Here are the key things you need to know...]\n[VISUAL: Conclusion shot]\n[AUDIO: Thanks for watching! Like and subscribe!]`,
    narration: `Haanji! Aaj hum baat karenge ${topic} ke baare mein. Ye bahut interesting hai. Chaliye shuru karte hain!`,
    durationEstimate: 45,
    hashtags: hashtags,
  };
}

/**
 * Extracts video file path from common locations on Android
 */
export function findRecentVideoFile(): string | null {
  // This would need to be implemented with actual file system access
  // For now, return null - the user will need to provide a path
  return null;
}

export interface VideoUploadOptions {
  videoPath: string;
  title: string;
  description: string;
  isShorts: boolean;
  tags?: string[];
  privacyStatus?: "public" | "unlisted" | "private";
}

export interface UploadResult {
  success: boolean;
  message: string;
  videoId?: string;
  url?: string;
}