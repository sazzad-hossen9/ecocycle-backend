import mongoose, { type Types } from "mongoose";

export interface IWasteCategory {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  description: string;
  acceptedExamples: string[];
  imageUrl: string;
  imagePublicId: string | null;
  pricePerKgMinor: number;
  isActive: boolean;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const wasteCategorySchema = new mongoose.Schema<IWasteCategory>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    slug: { type: String, required: true, trim: true, lowercase: true },
    description: { type: String, required: true, trim: true, maxlength: 800 },
    acceptedExamples: {
      type: [String],
      required: true,
      default: [],
      validate: {
        validator: (arr: string[]) =>
          arr.length >= 1 && arr.every((s) => s.trim().length > 0),
        message: "Provide at least one accepted waste example.",
      },
    },
    imageUrl: { type: String, required: true, trim: true },
    imagePublicId: { type: String, default: null, trim: true },
    pricePerKgMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (val: number) => Number.isSafeInteger(val) && val >= 0,
        message: "pricePerKgMinor must be a non-negative safe integer (paisa).",
      },
    },
    isActive: { type: Boolean, required: true, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    collection: "wasteCategories",
    timestamps: true,
  }
);

wasteCategorySchema.index({ slug: 1 }, { unique: true });
wasteCategorySchema.index({ name: 1 }, { unique: true });
wasteCategorySchema.index({ isActive: 1, name: 1 });

export const WasteCategoryModel =
  (mongoose.models.WasteCategory as mongoose.Model<IWasteCategory> | undefined) ??
  mongoose.model<IWasteCategory>("WasteCategory", wasteCategorySchema);
