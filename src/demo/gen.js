const crypto = require('crypto');
console.log("JWT_SECRET=" + crypto.randomBytes(32).toString('hex'));
console.log("PIN_PEPPER=" + crypto.randomBytes(32).toString('hex'));
console.log("SERVICE_API_KEY=" + crypto.randomBytes(32).toString('hex'));