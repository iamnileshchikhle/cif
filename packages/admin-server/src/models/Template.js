import mongoose from 'mongoose';
import { TEMPLATE_PROVIDER_TYPES } from 'cif';

const templateSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true },
    providerType: { type: String, required: true, default: 'whatsapp', enum: TEMPLATE_PROVIDER_TYPES },
    name: { type: String, required: true, trim: true },
    language: { type: String, default: '' },
    subject: { type: String, default: '' },
    category: { type: String, default: '' },
    status: { type: String, default: 'draft' },
    body: { type: String, default: '' },
    // Positional to the {{n}} placeholders in body — exampleValues[0] is {{1}}, etc.
    // Meta requires one of these per variable before it will accept a submission.
    exampleValues: { type: [String], default: [] },
    components: { type: [mongoose.Schema.Types.Mixed], default: [] },

    // Set once a whatsapp template has been submitted to Meta for review.
    metaTemplateId: { type: String },
    submittedViaCredentialId: { type: mongoose.Schema.Types.ObjectId, ref: 'Credential' },
    submittedAt: { type: Date },
    rejectedReason: { type: String }
  },
  { timestamps: true }
);

templateSchema.index({ organizationId: 1, providerType: 1, name: 1, language: 1 }, { unique: true });

export const Template = mongoose.model('Template', templateSchema);
