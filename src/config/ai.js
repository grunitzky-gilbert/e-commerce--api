// aiService.js
const OpenAI = require('openai');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
console.log('API Key Loaded:', process.env.OPENAI_API_KEY ? 'YES' : 'NO');

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

async function getAIResponse(prompt) {
  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: 500,
    });
    return response.choices[0].message.content.trim();
  } catch (err) {
    console.error('OpenAI error:', err);
    return 'Sorry, I could not process that. Can you rephrase?';
  }
}

async function generateAIProductDescription(productName) {
  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content:
            'You are an e-commerce assistant that writes short, catchy product descriptions.',
        },
        {
          role: 'user',
          content: `Write a 1-2 sentence attractive description for a product called "${productName}".`,
        },
      ],
      temperature: 0.7,
      max_tokens: 60,
    });
    return response.choices[0].message.content;
  } catch (error) {
    console.error('AI description error:', error);
    return 'High-quality product available for you.';
  }
}

module.exports = { getAIResponse, generateAIProductDescription };
