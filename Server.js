// === ES Module Setup ===
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import cron from 'node-cron';
import { GoogleGenerativeAI } from '@google/generative-ai';
import db from './db/firebase.js';

import blogTopicsJSON from './data/blogTopicsForNode.json' with { type: "json" };

const BLOG_TOPICS = blogTopicsJSON.blogTopics; // ✅ This is the array you need


console.log("Type of BLOG_TOPICS:", typeof BLOG_TOPICS);         // should be 'object'
console.log("Is Array?", Array.isArray(BLOG_TOPICS));            // should be true
console.log("Number of topics:", BLOG_TOPICS.length);            // should be 3+


// --- Simulate __dirname for ESM ---
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// === Load .env ===
dotenv.config();
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

// === Initialize Gemini AI ===
const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });

// === Track Published IDs ===
const publishedFilePath = path.join(__dirname, 'publishedIds.json');
let publishedIds = fs.existsSync(publishedFilePath)
  ? JSON.parse(fs.readFileSync(publishedFilePath, 'utf-8'))
  : [];

// === Utility: delay helper ===
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// === Generate Blog Content with retry on 429 ===
async function generateBlogContent(title) {
  const prompt = `Write a comprehensive, technically accurate, and well-structured blog post on the topic: "${title}".

Ensure the article is beginner to expert-friendly, with a progressive structure that explains core concepts first and then dives into advanced topics.

The blog should include:

    A clear title and engaging introduction

    Logical headings and subheadings with proper spacing

    Code examples, diagrams (describe them in text), or real-world analogies

    Step-by-step explanations of key concepts and workflows

    A summary or conclusion with takeaways

    Proper formatting with line breaks, lists, and paragraphs

    If applicable, mention relevant tools, libraries, or frameworks

    Include credible sources or references`;
  
  let retries = 3;
  let waitTime = 60000; // start with 60 seconds
  
  while (retries > 0) {
    try {
      const result = await model.generateContent(prompt);
      const response = await result.response;
      return response.text();
    } catch (err) {
      if (err.status === 429) {
        console.warn(`🕒 Rate limit hit, retrying in ${waitTime / 1000} seconds... (${retries} retries left)`);
        await delay(waitTime);
        retries--;
        waitTime *= 2; // exponential backoff
      } else {
        throw err;  // rethrow other errors
      }
    }
  }
  
  throw new Error("❌ Failed to generate content after multiple retries due to rate limits.");
}

// === Save Blog to Firebase Firestore ===
async function saveToFirestore(blog) {
  const docRef = db.collection('blogs').doc(`blog-${blog.id}`);
  await docRef.set(blog);
  console.log(`✅ Blog stored: ${blog.title}`);
}

// === Main Publish Task ===
async function publishNextBlog() {
  const nextBlog = BLOG_TOPICS.find((b) => !publishedIds.includes(b.id));
  if (!nextBlog) {
    console.log("🎉 All blogs have been published.");
    return;
  }

  console.log(`📝 Generating blog for: ${nextBlog.title}`);
  const content = await generateBlogContent(nextBlog.title);

  const blogToSave = {
    id: nextBlog.id,
    title: nextBlog.title,
    icon: nextBlog.icon,
    gradient: nextBlog.gradient,
    tags: nextBlog.tags,
    readTime: nextBlog.readTime,
    difficulty: nextBlog.difficulty,
    content: content, // override blank content from original
    createdAt: new Date().toISOString()
  };
  

  await saveToFirestore(blogToSave);
  publishedIds.push(nextBlog.id);
  fs.writeFileSync(publishedFilePath, JSON.stringify(publishedIds, null, 2));
}

// === CRON JOB (every 10 minutes) ===
cron.schedule('*/3 * * * *', async () => {
  console.log("\n🕑 Running scheduled blog publisher...");
  try {
    await publishNextBlog();
  } catch (err) {
    console.error("❌ Error:", err);
  }
});

// === First Run for Testing ===
(async () => {
  console.log("🚀 Blog publisher started");
})();
