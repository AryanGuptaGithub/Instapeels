import { NextRequest } from 'next/server';
import { findPublicFile, safeSegments, servePublicFile } from '@/lib/public-files';

// /api/serve-files/<folder>/<file...>: serves public/<folder>/<file...>.
// The next.config.mjs rewrites send /uploads, /arrivals, /blogs, /carousel,
// /fonts and /shop-by-concern here. Confined to public/ by lib/public-files.ts.
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  try {
    const { path } = await context.params;
    const segments = safeSegments(path);
    if (!segments || segments.length < 2) return await servePublicFile(null);
    const [folder, ...file] = segments;
    return await servePublicFile(await findPublicFile([folder], file));
  } catch (error) {
    console.error('❌ Error serving file:', error);
    return new Response('Internal Server Error', { status: 500 });
  }
}
