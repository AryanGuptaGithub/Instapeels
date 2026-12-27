import { NextRequest, NextResponse } from "next/server"
import { promises as fs } from "fs"
import { connectDB } from "@/lib/db"
import { Product } from "@/lib/models/product"
import { Blog } from "@/lib/models/blog"
import { Company } from "@/lib/models/company"
import { requireAdmin } from "@/lib/require-admin"
import { resolveImageForDelete } from "@/lib/public-files"

export async function DELETE(request: NextRequest) {
  try {
    // Admins only; the role is checked in the database
    const admin = await requireAdmin()
    if (!admin.ok) return admin.response

    const body = await request.json().catch(() => null)
    const imagePath = body?.path

    if (!imagePath) {
      return NextResponse.json(
        { success: false, error: "Image path is required" },
        { status: 400 }
      )
    }

    // Only image files in the image folders, and the final path must stay
    // inside that folder (lib/public-files.ts)
    const check = await resolveImageForDelete(imagePath)
    if (!check.ok) {
      return check.reason === "not_found"
        ? NextResponse.json({ success: false, error: "Image file not found" }, { status: 404 })
        : NextResponse.json({ success: false, error: "Invalid image path" }, { status: 400 })
    }
    const normalizedPath = check.normalized

    // Check if image is still being used
    await connectDB()

    // Check if image is used in products
    const productUsage = await Product.countDocuments({
      $or: [
        { image: normalizedPath },
        { images: normalizedPath },
        { "results.image": normalizedPath }
      ]
    })

    // Check if image is used in blogs
    const blogUsage = await Blog.countDocuments({ image: normalizedPath })

    // Check if image is used in companies
    const companyUsage = await Company.countDocuments({
      $or: [
        { logo: normalizedPath },
        { banner: normalizedPath },
        { "carouselImages.url": normalizedPath },
        { "newArrivals.image": normalizedPath },
        { "shopByConcern.image": normalizedPath }
      ]
    })

    const totalUsage = productUsage + blogUsage + companyUsage

    if (totalUsage > 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Image is still being used and cannot be deleted",
          usage: {
            products: productUsage,
            blogs: blogUsage,
            companies: companyUsage,
          }
        },
        { status: 400 }
      )
    }

    // Delete the file
    await fs.unlink(check.file)

    return NextResponse.json({
      success: true,
      message: "Image deleted successfully",
      path: normalizedPath
    })

  } catch (error) {
    console.error("Error deleting image:", error)
    return NextResponse.json(
      { success: false, error: "Failed to delete image" },
      { status: 500 }
    )
  }
}
