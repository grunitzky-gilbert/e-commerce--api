const { sendText } = require('../helper/whatsappAI');
const { generateAIProductDescription } = require('../config/ai');
const axios = require('axios');

// ==========================
// GLOBAL STORES
// ==========================
const conversationState = {};
const users = {};

// ==========================
// API INSTANCE axio making inhouse request
// ==========================
const API_BASE_URL = process.env.API_BASE_URL;
const axiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: { Authorization: `Bearer ${process.env.JWT_TOKEN}` },
});

// ==========================
// CATEGORIES
// ==========================
const categories = [
  { id: 1, name: 'Fashion' },
  { id: 2, name: 'Food && Beverages' },
  { id: 3, name: 'Beauty && Health' },
  { id: 4, name: 'Home && Garden' },
  { id: 5, name: 'Phone & Tablets' },
  { id: 6, name: 'Electronics' },
  { id: 7, name: 'Land' },
  { id: 8, name: 'Rooms' },
  { id: 9, name: 'Vehicles' },
  { id: 10, name: 'Sport & Outdoor' },
  { id: 11, name: 'Musical Instrument' },
  { id: 12, name: 'Arts and Handmade' },
];

// Categories that require inspection
const inspectionCategories = ['Land', 'Rooms', 'Vehicles'];

const handleOrder = async (userPhone) => {
  try {
    const userUid = users[userPhone]?.user_uid;
    if (!userUid) {
      await sendText(userPhone, {
        type: 'text',
        text: { body: 'Unable to fetch orders. User not found.' },
      });
      return;
    }

    // Fetch regular orders
    const { data: ordersData } = await axiosInstance.get(`/getProductX/${userUid}`);
    const regularOrders = ordersData || [];

    // Fetch inspection bookings
    const { data: inspectionData } = await axiosInstance.get(`/getInspectionBookings/${userUid}`);
    const inspectionBookings = inspectionData || [];

    let orderSummary = '📦 *My Orders:*\n\n';

    // Regular orders
    if (regularOrders.length) {
      orderSummary += '🛒 *Regular Orders*\n\n';
      regularOrders.forEach((product, index) => {
        orderSummary += `🆔 *Order ${index + 1}*\n• Order ID: *${product.orderID}*\n• Status: *${product.Status || 'Pending'}*\n`;
        (product.items || []).forEach((item, i) => {
          const totalLine = item.product_price * item.product_quantity;
          orderSummary += `${i + 1}. *${item.product_name}* — Qty: ${item.product_quantity} — $${totalLine}\n`;
        });
        const subTotal = product.subTotal || 0;
        const delivery = subTotal * 0.1;
        const total = subTotal + delivery;
        orderSummary += `Subtotal: $${subTotal} | Delivery: $${delivery} | Total: $${total}\n`;
        orderSummary += '-----------------------------------\n';
      });
    } else {
      orderSummary += '🛒 You have no regular orders.\n\n';
    }

    // Inspection bookings
    if (inspectionBookings.length) {
      orderSummary += '🔍 *Inspection Bookings*\n\n';
      inspectionBookings.forEach((ins, index) => {
        orderSummary += `🆔 *Booking ${index + 1}*\n• Product: *${ins.product_name}*\n• Status: *${ins.status || 'Pending'}*\n• Fee Paid: $${ins.fee}\n• Date: ${new Date(ins.date).toLocaleString()}\n`;
        orderSummary += `• To reschedule: Reply *reschedule_${index + 1}*\n`;
        orderSummary += '-----------------------------------\n';
      });
    } else {
      orderSummary += '🔍 You have no inspection bookings.\n';
    }

    orderSummary += `\n🏠 Type *home* to return to the main menu.`;

    // Save inspection bookings for reschedule
    conversationState[userPhone].inspectionBookings = inspectionBookings;

    await sendText(userPhone, {
      messaging_product: 'whatsapp',
      to: userPhone,
      type: 'text',
      text: { body: orderSummary },
    });

    conversationState[userPhone].state = 'home';
  } catch (error) {
    console.error('Order Fetch Error:', error);
    await sendText(userPhone, {
      messaging_product: 'whatsapp',
      to: userPhone,
      type: 'text',
      text: { body: 'Failed to fetch your orders. Please try again later.' },
    });
  }
};

// ==========================
// FETCH PRODUCTS FROM API
// ==========================
const getProductsByCategory = async (categoryName) => {
  let endpoint = '/getProductX';

  if (categoryName === 'Food && Beverages') endpoint = '/getFoodX';
  else if (categoryName === 'Phone & Tablets') endpoint = '/getPhoneX';
  else if (categoryName === 'Land') endpoint = '/getLandX';
  else if (categoryName === 'Rooms') endpoint = '/getRoomX';
  else if (categoryName === 'Vehicles') endpoint = '/getVehicleX';

  const { data } = await axiosInstance.get(endpoint);
  return data;
};

// ==========================
// DISPLAY CATEGORIES
// ==========================
const handleCategories = async (userPhone) => {
  conversationState[userPhone] = {
    state: 'select_category',
    currentPage: 1,
    products: [],
    categoryName: '',
    selectedProduct: null,
    cart: [],
    delivery: {},
  };

  let text = `🛍 *Available Categories:*\n\n`;
  categories.forEach((c) => (text += `${c.id}. ${c.name}\n`));
  text += `\n👉 Reply with the *category number* to continue.`;

  await sendText(userPhone, { type: 'text', text: { body: text } });
};

// ==========================
// DISPLAY PRODUCTS + AI DESCRIPTION
// ==========================
const displayProducts = async (userPhone, categoryName, page = 1) => {
  const state = conversationState[userPhone];
  const productsPerPage = 3;

  const allProducts = await getProductsByCategory(categoryName);
  const start = (page - 1) * productsPerPage;
  const paginated = allProducts.slice(start, start + productsPerPage);

  if (!paginated.length) {
    return sendText(userPhone, {
      type: 'text',
      text: { body: 'No products found.' },
    });
  }

  state.products = paginated;
  state.currentPage = page;
  state.state = 'select_products';

  for (const product of paginated) {
    const description = await generateAIProductDescription(
      product.productName ?? product.itemName ?? product.model ?? product.brand ?? 'this product'
    );

    const title =
      product.productName ??
      product.roomLocation ??
      product.land_location ??
      `${product.brand} ${product.model}`;

    const price =
      product.product_price ?? product.landPrice ?? product.roomPrice ?? product.product_price;

    const imageLink =
      product.produc_front_images ||
      product.produc_back_images ||
      product.produc_other_images ||
      '';

    await sendText(userPhone, {
      type: 'interactive',
      interactive: {
        type: 'button',
        body: {
          image: { link: imageLink },
          text: `🛍️ *${title}*\n💵 Price: $${price}\n\n_${description}_`,
        },
        action: {
          buttons: [
            {
              type: 'reply',
              reply: { id: `select_${product.id}`, title: 'Select' },
            },
          ],
        },
      },
    });
  }

  // Pagination buttons
  const buttons = [];
  if (start > 0)
    buttons.push({
      type: 'reply',
      reply: { id: 'prev_page', title: '⬅️ Prev' },
    });

  if (start + productsPerPage < allProducts.length)
    buttons.push({
      type: 'reply',
      reply: { id: 'next_page', title: '➡️ Next' },
    });

  if (buttons.length) {
    await sendText(userPhone, {
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: 'Navigate products:' },
        action: { buttons },
      },
    });
  }
};

// ==========================
// HANDLE PRODUCT SELECTION
// ==========================
async function handleProductAction(userPhone, messageText) {
  const state = conversationState[userPhone];

  if (messageText === 'next_page')
    return displayProducts(userPhone, state.categoryName, state.currentPage + 1);

  if (messageText === 'prev_page')
    return displayProducts(userPhone, state.categoryName, state.currentPage - 1);

  if (messageText.startsWith('select_')) {
    const id = messageText.split('_')[1];
    const product = state.products.find((p) => String(p.id) === id);

    if (!product)
      return sendText(userPhone, {
        type: 'text',
        text: { body: 'Product not found.' },
      });

    state.selectedProduct = product;

    // ---- Inspection Required Check ----
    if (inspectionCategories.includes(state.categoryName)) {
      state.state = 'inspection_booking';
      return sendText(userPhone, {
        type: 'text',
        text: {
          body: `🔍 *Inspection Required*\n\nThis item must be inspected before purchase.\nInspection Fee: *$25*\n\nType *inspect* to book inspection.`,
        },
      });
    }

    // Normal product → ask quantity
    state.state = 'enter_quantity';
    return sendText(userPhone, {
      type: 'text',
      text: { body: `How many *${product.productName}* do you want?` },
    });
  }

  return sendText(userPhone, {
    type: 'text',
    text: { body: 'Please select a valid option.' },
  });
}
async function scheduleInspectionReminder(userPhone, productName, dateTime) {
  const now = new Date();
  const appointmentTime = new Date(dateTime);
  const msBefore = appointmentTime.getTime() - now.getTime() - 60 * 60 * 1000; // 1 hour before

  if (msBefore > 0) {
    setTimeout(() => {
      sendText(userPhone, {
        type: 'text',
        text: { body: `⏰ Reminder: Your inspection for *${productName}* is in 1 hour.` },
      });
    }, msBefore);
  }
}

// ==========================
// HANDLE QUANTITY
// ==========================
async function handleQuantity(userPhone, messageText) {
  const state = conversationState[userPhone];
  const product = state.selectedProduct;

  const quantity = Number(messageText);
  if (isNaN(quantity) || quantity <= 0) {
    return sendText(userPhone, {
      type: 'text',
      text: { body: 'Enter a valid number.' },
    });
  }

  const price = parseFloat(product.product_price || 0);
  state.cart.push({
    ...product,
    quantity,
    line_total: quantity * price,
  });

  state.state = 'select_products';

  return sendText(userPhone, {
    type: 'text',
    text: {
      body: `🛒 Added *${quantity} x ${product.productName}*\n\nType *cart* to view cart.`,
    },
  });
}

// ==========================
// INSPECTION HANDLER
// ==========================
async function handleInspection(userPhone, messageText) {
  const state = conversationState[userPhone];
  const product = state.selectedProduct;
  if (messageText.toLowerCase() !== 'inspect')
    return sendText(userPhone, {
      type: 'text',
      text: { body: 'Type *inspect* to book inspection.' },
    });

  state.state = 'inspection_payment';
  await sendText(userPhone, {
    type: 'text',
    text: {
      body: `💼 Book inspection for *${product.productName}*\nFee: $25\nClick to pay: example.com/pay/25\nType *paid* after payment.`,
    },
  });
}

// ==========================
// CONFIRM INSPECTION PAYMENT
// ==========================
async function confirmInspectionPayment(userPhone, messageText) {
  const state = conversationState[userPhone];
  const product = state.selectedProduct;
  if (messageText.toLowerCase() !== 'paid')
    return sendText(userPhone, {
      type: 'text',
      text: { body: 'Type *paid* after making payment.' },
    });

  const bookingDate = new Date().toISOString();

  const { data } = await axiosInstance.post('/bookInspection', {
    product_id: product.id,
    product_name: product.productName,
    user_uid: users[userPhone]?.user_uid || '',
    fee: 25,
    date: bookingDate,
    category: state.categoryName,
  });

  console.log('Inspection Booking Response:', data);
  // Schedule reminder 1 hour before
  scheduleInspectionReminder(userPhone, product.productName, bookingDate);

  state.state = 'home';
  await sendText(userPhone, {
    type: 'text',
    text: {
      body: `✅ Inspection booked successfully!\nDate: ${new Date(bookingDate).toLocaleString()}\nType *home* to return to menu.`,
    },
  });
}

// ==========================
// VIEW CART
// ==========================
async function viewCart(userPhone) {
  const state = conversationState[userPhone];

  if (!state.cart.length)
    return sendText(userPhone, {
      type: 'text',
      text: { body: '🛒 Your cart is empty.' },
    });

  let msg = '🛒 *Your Cart:*\n\n';
  let total = 0;

  state.cart.forEach((item, i) => {
    msg += `${i + 1}. ${item.productName} — Qty: ${item.quantity} — $${item.line_total}\n`;
    total += item.line_total;
  });

  msg += `\n*Total:* $${total}\nType *checkout* or *remove <number>*`;

  state.state = 'cart_actions';

  await sendText(userPhone, { type: 'text', text: { body: msg } });
}

// ==========================
// HANDLE CART ACTIONS & DELIVERY
// ==========================
async function handleCartAction(userPhone, messageText) {
  const state = conversationState[userPhone];

  if (messageText.toLowerCase() === 'checkout') {
    state.state = 'enter_delivery';
    await sendText(userPhone, {
      type: 'text',
      text: { body: 'Please enter your full name for delivery:' },
    });
    return;
  }

  if (state.state === 'enter_delivery') {
    state.delivery = state.delivery || {};
    if (!state.delivery.fullName) {
      state.delivery.fullName = messageText;
      await sendText(userPhone, { type: 'text', text: { body: 'Enter your delivery address:' } });
      return;
    }
    if (!state.delivery.address) {
      state.delivery.address = messageText;
      await sendText(userPhone, { type: 'text', text: { body: 'Enter your country:' } });
      return;
    }
    if (!state.delivery.country) {
      state.delivery.country = messageText;
      await sendText(userPhone, { type: 'text', text: { body: 'Enter your city:' } });
      return;
    }
    if (!state.delivery.city) {
      state.delivery.city = messageText;
      await sendText(userPhone, { type: 'text', text: { body: 'Enter your phone number:' } });
      return;
    }
    if (!state.delivery.phone) {
      state.delivery.phone = messageText;
      await sendText(userPhone, {
        type: 'text',
        text: { body: 'Enter your country code (e.g., +233):' },
      });
      return;
    }

    // Place order
    await placeOrderWithDelivery(userPhone);
    return;
  }

  if (messageText.startsWith('remove')) {
    const num = parseInt(messageText.split(' ')[1]) - 1;
    if (isNaN(num) || num < 0 || num >= state.cart.length) {
      return sendText(userPhone, { type: 'text', text: { body: 'Invalid item number.' } });
    }
    const removed = state.cart.splice(num, 1);
    await sendText(userPhone, {
      type: 'text',
      text: { body: `Removed *${removed[0].productName}*.` },
    });
    return viewCart(userPhone);
  }
}

// ==========================
// PLACE ORDER WITH DELIVERY
// ==========================
async function placeOrderWithDelivery(userPhone) {
  try {
    const state = conversationState[userPhone];
    const cart = state.cart || [];
    const d = state.delivery || {};

    if (!cart.length) {
      return sendText(userPhone, { type: 'text', text: { body: 'Your cart is empty.' } });
    }

    const userUid = users[userPhone]?.user_uid || '';
    const date = new Date().toISOString();
    const total = cart.reduce((sum, item) => sum + item.line_total, 0);

    for (const item of cart) {
      await axiosInstance.post('/addOrders', {
        odID: item.orderId || '',
        mUid: item.merchant_uid || '',
        p_code: item.product_code || '',
        p_name: item.productName || item.itemName || '',
        p_price: item.product_price,
        p_quantity: item.quantity,
        product_delivery_fee: 0,
        product_ordered_category: state.categoryName,
        p_color: item.color || '',
        p_size: item.size || '',
        p_status: 'pending',
        p_user_uid: userUid,
        p_produc_front_images: item.produc_front_images || '',
        p_produc_side_images: item.produc_side_images || '',
        p_produc_back_images: item.produc_back_images || '',
      });
    }

    await axiosInstance.post('/addOrdersAddress', {
      date,
      user_name: d.fullName,
      address: d.address,
      country: d.country,
      code: d.code,
      phone: `${d.code}${d.phone}`,
      user_uid: userUid,
      orderID: '',
      user_country: d.country,
      city: d.city,
    });

    await sendText(userPhone, {
      messaging_product: 'whatsapp',
      to: userPhone,
      type: 'text',
      text: {
        body: `🎉 *Order Placed Successfully!*\n\n🧾 *Total:* $${total}\n📦 *Delivering to:*\n• *${d.fullName}*\n• ${d.address}\n• ${d.city}, ${d.country}\n• 📞 ${d.code}${d.phone}\n\nThank you for shopping with us! 🙏`,
      },
    });

    state.cart = [];
    state.state = 'home';
  } catch (err) {
    console.error('placeOrderWithDelivery error:', err?.response?.data || err.message);
    await sendText(userPhone, {
      messaging_product: 'whatsapp',
      to: userPhone,
      type: 'text',
      text: { body: 'Something went wrong placing your order. Please try again.' },
    });
  }
}
async function handleRescheduleDate(userPhone, messageText) {
  const state = conversationState[userPhone];
  if (!state.rescheduleBookingIndex) {
    // Parse reschedule command
    const match = messageText.match(/^reschedule_(\d+)$/i);
    if (!match) return;

    state.rescheduleBookingIndex = parseInt(match[1], 10) - 1;
    const booking = state.inspectionBookings?.[state.rescheduleBookingIndex];
    if (!booking) return;

    state.state = 'reschedule_date';
    return sendText(userPhone, {
      type: 'text',
      text: {
        body: `Enter the new inspection date for *${booking.product_name}* (YYYY-MM-DD HH:mm):`,
      },
    });
  }

  // User entered new date
  const booking = state.inspectionBookings[state.rescheduleBookingIndex];
  if (!booking) return;

  try {
    await axiosInstance.post(`/rescheduleInspection/${booking.id}`, { newDate: messageText });
    scheduleInspectionReminder(userPhone, booking.product_name, messageText);

    await sendText(userPhone, {
      type: 'text',
      text: {
        body: `✅ Inspection for *${booking.product_name}* rescheduled to *${messageText}*.`,
      },
    });

    state.state = 'home';
    state.rescheduleBookingIndex = null;
  } catch (err) {
    console.error('Reschedule Error:', err);
    await sendText(userPhone, {
      type: 'text',
      text: { body: 'Failed to reschedule. Please try again.' },
    });
  }
}

// ==========================
// MAIN ENTRY
// ==========================
async function handleUserMessage(userPhone, messageText) {
  const state = conversationState[userPhone] || {};

  if (messageText.toLowerCase() === 'cart') return viewCart(userPhone);

  if (state.state === 'reschedule_date' || /^reschedule_\d+$/i.test(messageText))
    return handleRescheduleDate(userPhone, messageText);

  switch (state.state) {
    case undefined:
    case 'start':
      return handleCategories(userPhone);

    case 'select_category': {
      const index = parseInt(messageText) - 1;
      if (!categories[index])
        return sendText(userPhone, { type: 'text', text: { body: 'Invalid category.' } });
      state.categoryName = categories[index].name;
      return displayProducts(userPhone, state.categoryName, 1);
    }

    case 'select_products':
      return handleProductAction(userPhone, messageText);

    case 'enter_quantity':
      return handleQuantity(userPhone, messageText);

    case 'cart_actions':
      return handleCartAction(userPhone, messageText);

    case 'inspection_booking':
      return handleInspection(userPhone, messageText);

    case 'inspection_payment':
      return confirmInspectionPayment(userPhone, messageText);

    case 'view_orders':
      return handleOrder(userPhone);

    default:
      return handleCategories(userPhone);
  }
}

// ==========================
// RESOLVER FOR PROMISE-BASED INPUT
// ==========================
function resolveIncomingMessage(userPhone, messageText) {
  if (conversationState[userPhone]?.resolver) {
    conversationState[userPhone].resolver(messageText);
    conversationState[userPhone].resolver = null;
  }
}

// ==========================
// EXPORTS
// ==========================
module.exports = {
  handleUserMessage,
  resolveIncomingMessage,
  isShoppingState: (phone) => !!conversationState[phone],
};
