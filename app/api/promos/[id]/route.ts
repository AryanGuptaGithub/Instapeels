import { connectDB } from "@/lib/db";
import { Promo } from "@/lib/models/promo";
import { NextResponse, type NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/route";
import { requireAdmin } from "@/lib/require-admin";

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await connectDB();

    const promo = await Promo.findById(params.id);

    if (!promo) {
      return NextResponse.json({ error: "Promo not found" }, { status: 404 });
    }

    return NextResponse.json(promo);
  } catch (error) {
    console.error("Error fetching promo:", error);
    return NextResponse.json(
      { error: "Failed to fetch promo" },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    // Admins only; the role is checked in the database
    const admin = await requireAdmin();
    if (!admin.ok) return admin.response;

    await connectDB();

    const body = await request.json();
    const {
      title,
      message,
      link,
      linkText,
      backgroundColor,
      textColor,
      isActive,
      priority,
    } = body;

    const promo = await Promo.findByIdAndUpdate(
      params.id,
      {
        title,
        message,
        link: link || "",
        linkText: linkText || "",
        backgroundColor: backgroundColor || "#000000",
        textColor: textColor || "#ffffff",
        isActive: isActive ?? true,
        priority: priority || 0,
      },
      { new: true }
    );

    if (!promo) {
      return NextResponse.json({ error: "Promo not found" }, { status: 404 });
    }

    return NextResponse.json(promo);
  } catch (error) {
    console.error("Error updating promo:", error);
    return NextResponse.json(
      { error: "Failed to update promo" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    // Admins only; the role is checked in the database
    const admin = await requireAdmin();
    if (!admin.ok) return admin.response;

    await connectDB();

    const promo = await Promo.findByIdAndDelete(params.id);

    if (!promo) {
      return NextResponse.json({ error: "Promo not found" }, { status: 404 });
    }

    return NextResponse.json({ message: "Promo deleted successfully" });
  } catch (error) {
    console.error("Error deleting promo:", error);
    return NextResponse.json(
      { error: "Failed to delete promo" },
      { status: 500 }
    );
  }
}
