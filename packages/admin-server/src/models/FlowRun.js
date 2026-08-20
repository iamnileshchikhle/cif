import mongoose from 'mongoose';

const stepSchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    status: { type: String, enum: ['ok', 'failed', 'skipped'], required: true },
    detail: { type: String, default: '' },
    at: { type: Date, default: Date.now }
  },
  { _id: false }
);

// Every evaluation, including the ones that decided not to act. "Why didn't my
// automation fire?" is the question this collection exists to answer, and it
// can only answer it if skips are recorded as loudly as runs.
const flowRunSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    flowId: { type: mongoose.Schema.Types.ObjectId, ref: 'Flow', required: true, index: true },

    status: { type: String, enum: ['completed', 'failed', 'skipped'], required: true },
    // Set when status is 'skipped': which gate stopped it, in plain words.
    skipReason: { type: String, default: '' },

    triggerType: { type: String, required: true },
    contact: { type: String, default: '' },
    messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Message' },
    context: { type: mongoose.Schema.Types.Mixed, default: {} },

    steps: { type: [stepSchema], default: [] },
    error: { type: String, default: '' },

    // Set when the run was a dry run from the editor rather than a real event.
    simulated: { type: Boolean, default: false }
  },
  { timestamps: true }
);

flowRunSchema.index({ organizationId: 1, createdAt: -1 });

export const FlowRun = mongoose.model('FlowRun', flowRunSchema);
