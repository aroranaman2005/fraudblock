import express from 'express';
import cors from 'cors';
import http from 'http';
import prisma from './src/db.js';
import { sendToML } from './src/utils/mlClient.js';

const app = express();
app.use(cors());
app.use(express.json());

app.post('/api/transactions', async (req, res) => {
    try {
        const data = req.body;
        const oldBalance = data.old_balance ?? data.oldbalanceOrg ?? 0;
        const newBalance = data.new_balance ?? data.newbalanceOrig ?? 0;

        const mlData = {
            customer_id: data.customer_id,
            amount: data.amount,
            old_balance: oldBalance,
            new_balance: newBalance,
            location: data.location || "UNKNOWN",
            type: data.type,
            step: data.step || 1,
            oldbalanceDest: data.oldbalanceDest || 0,
            newbalanceDest: data.newbalanceDest || 0
        };

        const result = await sendToML(mlData, true);
        console.log('ML Result:', result);

        const saved = await prisma.transaction.create({
            data: {
                customer_id: data.customer_id,
                amount: data.amount,
                old_balance: oldBalance,
                new_balance: newBalance,
                location: data.location || "UNKNOWN",
                tr_type: data.type,
                fraud: result.fraud === 1,
                probability: result.probability,
                risk_level: result.risk_level || "unknown",
                recommended_action: result.recommended_action || "review",
                explanation: result.explanation ? JSON.stringify(result.explanation) : null,
                model_version: result.model_version || "1.0.0"
            },
        });

        res.json({
            status: 'success',
            result: saved,
            prediction: {
                probability: result.probability,
                risk_level: result.risk_level,
                recommended_action: result.recommended_action
            }
        });
    } catch (error) {
        console.error('Error:', error);
        res.status(500).json({error: error.message});
    }
});

const server = http.createServer(app);
server.listen(5000, () => {
    console.log('Test server on port 5000');
});

// Keep alive
process.on('SIGINT', () => process.exit());
process.stdin.resume();