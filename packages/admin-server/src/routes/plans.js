import { Router } from 'express';
import { Plan } from '../models/Plan.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

export const plansRouter = Router();

// Public — a prospective signup needs to see pricing before creating an account.
plansRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const plans = await Plan.find().sort({ order: 1 });
    res.json(plans);
  })
);
