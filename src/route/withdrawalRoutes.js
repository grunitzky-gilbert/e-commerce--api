const express = require('express');
const router = express.Router();
router.use(express.json({ limit: '20mb' }));
router.use(express.urlencoded({ limit: '20mb', extended: true }));
// Import the controller functions you just created
const { handleWithdrawalRequest } = require('./aggregator');
const { handleAgentWithdrawalRequest } = require('./agentAggregator');

// Define the POST endpoints
router.post('/merchant/withdrawal', handleWithdrawalRequest);
router.post('/agent/withdrawal', handleAgentWithdrawalRequest);

module.exports = router;
