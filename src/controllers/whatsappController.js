const { handleShoppingMessage, isShoppingState } = require('../flow/shoppingFlow');
const { getAIResponse } = require('../config/ai');
const { sendText } = require('../helper/whatsappAI');

async function handleWhatsAppMessage(req, res) {
  const incomingMessage = req.body;
  const userPhone = incomingMessage.from;
  const messageText = incomingMessage.text?.body?.trim();

  if (!messageText) return res.sendStatus(200);

  if (isShoppingState(userPhone)) {
    await handleShoppingMessage(userPhone, messageText);
  } else {
    const aiReply = await getAIResponse(messageText);
    await sendText(userPhone, aiReply);
  }

  res.sendStatus(200);
}

module.exports = { handleWhatsAppMessage };
