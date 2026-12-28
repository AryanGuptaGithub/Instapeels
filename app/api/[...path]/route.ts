import { NextRequest } from 'next/server';
import { PUBLIC_SEARCH_FOLDERS, findPublicFile, safeSegments, servePublicFile } from '@/lib/public-files';

// Catch-all for /api/* paths no other route handles: serves files uploaded
// into public/ after the build. Confined to public/ by lib/public-files.ts.
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  try {
    const { path } = await context.params;
    const segments = safeSegments(path);
    const file = segments ? await findPublicFile(PUBLIC_SEARCH_FOLDERS, segments) : null;
    return await servePublicFile(file);
  } catch (error) {
    console.error('❌ Error serving file:', error);
    return new Response('Internal Server Error', { status: 500 });
  }
}
