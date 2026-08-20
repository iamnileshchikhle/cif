import mongoose from 'mongoose';
import { FLOW_TRIGGER_TYPES, FLOW_ACTION_TYPES } from 'cif';

const actionSchema = new mongoose.Schema(
  {
    type: { type: String, required: true, enum: FLOW_ACTION_TYPES },
    config: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { _id: false }
);

const conditionSchema = new mongoose.Schema(
  {
    field: { type: String, required: true },
    operator: { type: String, required: true },
    value: { type: String, default: '' }
  },
  { _id: false }
);

// An automation: when this happens, and these things are true, do that.
const flowSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    enabled: { type: Boolean, default: false },

    trigger: {
      type: { type: String, required: true, enum: FLOW_TRIGGER_TYPES },
      config: { type: mongoose.Schema.Types.Mixed, default: {} }
    },

    // Optionally narrowed to one channel or one line. Empty means every one.
    providerType: { type: String, default: null },
    credentialId: { type: mongoose.Schema.Types.ObjectId, ref: 'Credential', default: null },

    conditions: { type: [conditionSchema], default: [] },
    conditionMatch: { type: String, enum: ['all', 'any'], default: 'all' },

    actions: { type: [actionSchema], default: [] },

    // Cheap counters so the list can show whether a flow is doing anything,
    // without aggregating the run log on every page load.
    runCount: { type: Number, default: 0 },
    lastRunAt: { type: Date },
    lastRunStatus: { type: String, enum: ['completed', 'failed', 'skipped'], default: null }
  },
  { timestamps: true }
);

flowSchema.index({ organizationId: 1, enabled: 1, 'trigger.type': 1 });

export const Flow = mongoose.model('Flow', flowSchema);
