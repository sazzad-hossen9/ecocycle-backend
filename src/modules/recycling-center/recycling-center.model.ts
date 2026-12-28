import mongoose, { type Types } from "mongoose";

export interface IRecyclingCenter {
  _id: Types.ObjectId;
  name: string;
  city: string;
  address: string;
  acceptedCategoryIds: Types.ObjectId[];
  contactPhone: string | null;
  isActive: boolean;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const recyclingCenterSchema = new mongoose.Schema<IRecyclingCenter>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    city: { type: String, required: true, trim: true, maxlength: 80 },
    address: { type: String, required: true, trim: true, maxlength: 250 },
    acceptedCategoryIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "WasteCategory" }],
      default: [],
    },
    contactPhone: { type: String, default: null, trim: true, maxlength: 20 },
    isActive: { type: Boolean, required: true, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    collection: "recyclingCenters",
    timestamps: true,
  }
);

recyclingCenterSchema.index({ name: 1, city: 1 }, { unique: true });
recyclingCenterSchema.index({ isActive: 1 });

export const RecyclingCenterModel =
  (mongoose.models.RecyclingCenter as mongoose.Model<IRecyclingCenter> | undefined) ??
  mongoose.model<IRecyclingCenter>("RecyclingCenter", recyclingCenterSchema);
