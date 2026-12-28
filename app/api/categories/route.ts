import { connectDB } from "@/lib/db";
import { Category } from "@/lib/models/category";
import { Company } from "@/lib/models/company";
import { User } from "@/lib/models/user";
import { NextResponse, type NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { requireAdmin } from "@/lib/require-admin";

export async function GET(request: NextRequest) {
  try {
    await connectDB();

    const { searchParams } = new URL(request.url);
    const company = searchParams.get("company");
    const all = searchParams.get("all");
    const flat = searchParams.get("flat") === "true";

    let query: any = { isActive: true };

    if (company) {
      const companyDoc = await Company.findOne({ slug: company });
      if (companyDoc) {
        query.company = companyDoc._id;
      }
    }

    if (all === "true") {
      query = {};
    }

    const categories = await Category.find(query)
      .setOptions({ strictPopulate: false })
      .populate("company", "name slug")
      .populate("parent", "name slug")
      .sort({ createdAt: -1 });

    if (flat) {
      return NextResponse.json(categories);
    }

    // Build hierarchical structure
    const mainCategories = categories.filter((cat) => !cat.parent);
    const subCategories = categories.filter((cat) => cat.parent);

    const hierarchical = mainCategories.map((main) => ({
      ...main.toObject(),
      subCategories: subCategories.filter(
        (sub) => sub.parent && sub.parent._id.toString() === main._id.toString()
      ),
    }));

    return NextResponse.json(hierarchical);
  } catch (error) {
    // console.error("Error fetching categories:", error);
    return NextResponse.json(
      { error: "Failed to fetch categories" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    // Admins only; the role is checked in the database
    const admin = await requireAdmin();
    if (!admin.ok) return admin.response;

    const body = await request.json();
    const { name, slug, description, image, company, parent, isActive } = body;

    const category = new Category({
      name,
      slug: slug || name.toLowerCase().replace(/\s+/g, "-"),
      description,
      image,
      company,
      parent: parent || null,
      isActive: isActive ?? true,
    });

    await category.save();

    return NextResponse.json(category, { status: 201 });
  } catch (error) {
    // console.error("Error creating category:", error);
    return NextResponse.json(
      { error: "Failed to create category" },
      { status: 500 }
    );
  }
}
