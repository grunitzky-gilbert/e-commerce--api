// ...existing code...
const axios = require('axios');

async function convertUsdToGhs(amountUsd) {
  const fallbackRate = parseFloat(process.env.USD_TO_GHS_RATE) || null;
  console.warn(` amount`, amountUsd);

  const apis = [
    {
      url: 'https://hexarate.paikama.co/api/rates/latest/USD?target=GHS',
      extract: (d) => d?.mid || d?.rates?.GHS || d?.data?.mid,
    },
    {
      url: 'https://api.exchangerate.host/latest?base=USD&symbols=GHS',
      extract: (d) => d?.rates?.GHS,
    },
    {
      url: 'https://open.er-api.com/v6/latest/USD',
      extract: (d) => d?.rates?.GHS,
    },
  ];

  for (const api of apis) {
    try {
      const resp = await axios.get(api.url, { timeout: 5000 });
      const rate = api.extract(resp.data);
      if (rate && typeof rate === 'number' && rate > 0) {
        console.warn(`rate`, rate);
        const convertedAmount = rate * amountUsd;
        console.warn(`converted amount`, convertedAmount);

        return {
          success: true,
          rate,
          original_amount_usd: amountUsd,
          converted_amount_ghs: Number(convertedAmount.toFixed(2)),
          source: api.url,
        };
      } else {
        console.warn(`Currency converter: no valid rate from ${api.url}`, resp.data);
      }
    } catch (err) {
      console.warn(`Currency converter: request failed for ${api.url}:`, err.message);
    }
  }

  if (fallbackRate) {
    const convertedAmount = fallbackRate * amountUsd;
    console.warn('Currency converter: using fallback USD_TO_GHS_RATE from env');
    return {
      success: true,
      rate: fallbackRate,
      original_amount_usd: amountUsd,
      converted_amount_ghs: Number(convertedAmount.toFixed(2)),
      source: 'env:USD_TO_GHS_RATE',
    };
  }

  console.error('Currency conversion error: Unable to fetch USD → GHS exchange rate.');
  return {
    success: false,
    message: 'Currency conversion failed. No available rate.',
  };
}

module.exports = convertUsdToGhs;
