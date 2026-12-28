import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { PaymentSettings } from "@/lib/models/payment-settings";
import { connectDB } from "@/lib/db";
import { User } from "@/lib/models/user";
import { requireAdmin } from "@/lib/require-admin";

export async function GET(request: NextRequest) {
  try {
    // Admins only; the role is checked in the database
    const admin = await requireAdmin();
    if (!admin.ok) return admin.response;

    let settings = await PaymentSettings.findOne();

    if (!settings) {
      settings = await PaymentSettings.create({
        enableCOD: true,
        enableRazorpay: true,
        minCODAmount: 0,
        maxCODAmount: 100000,
      });
    }

    return NextResponse.json(settings);
  } catch (error) {
    console.error("Error fetching payment settings:", error);
    return NextResponse.json(
      { error: "Failed to fetch payment settings" },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    // Admins only; the role is checked in the database
    const admin = await requireAdmin();
    if (!admin.ok) return admin.response;

    const { enableCOD, enableRazorpay, minCODAmount, maxCODAmount } =
      await request.json();

    let settings = await PaymentSettings.findOne();

    if (!settings) {
      settings = await PaymentSettings.create({
        enableCOD,
        enableRazorpay,
        minCODAmount,
        maxCODAmount,
      });
    } else {
      settings.enableCOD = enableCOD;
      settings.enableRazorpay = enableRazorpay;
      settings.minCODAmount = minCODAmount;
      settings.maxCODAmount = maxCODAmount;
      await settings.save();
    }

    return NextResponse.json(settings);
  } catch (error) {
    console.error("Error updating payment settings:", error);
    return NextResponse.json(
      { error: "Failed to update payment settings" },
      { status: 500 }
    );
  }
}
