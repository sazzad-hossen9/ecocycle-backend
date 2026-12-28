import mongoose, { type Types } from "mongoose";

export interface IServiceArea {
  _id: Types.ObjectId;
  name: string;
  city: string;
  description: string;
  isActive: boolean;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const serviceAreaSchema = new mongoose.Schema<IServiceArea>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    city: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    isActive: { type: Boolean, required: true, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    collection: "serviceAreas",
    timestamps: true,
  }
);

serviceAreaSchema.index({ name: 1, city: 1 }, { unique: true });
serviceAreaSchema.index({ isActive: 1, city: 1 });

export const ServiceAreaModel =
  (mongoose.models.ServiceArea as mongoose.Model<IServiceArea> | undefined) ??
  mongoose.model<IServiceArea>("ServiceArea", serviceAreaSchema);
