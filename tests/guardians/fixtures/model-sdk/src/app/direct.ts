// Violations: other model SDKs, and raw HTTP to OpenRouter (this comment about openrouter.ai is not one).
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { Mistral } from "@mistralai/mistralai";
import OpenAI from "openai";

const base = "https://openrouter.ai/api/v1";
const host = "openrouter.ai";
export const call = (path: string) => fetch(`https://OpenRouter.ai/${path}`);
export const sdks = [Anthropic, GoogleGenAI, GoogleGenerativeAI, Mistral, OpenAI, base, host];
