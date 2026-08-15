import { isStrictUuid } from "./uuid";

type PhotoAsset = { objectKey: string; originalName: string };
type ImageVariant = "thumbnail" | "display";
type RouteContext = { params: Promise<{ photoId: string }> };

type PublicImageDependencies = {
  findAsset(photoId: string, variant: ImageVariant): Promise<PhotoAsset | null>;
  createSigner(): Promise<{
    signGet(input: { objectKey: string; expiresAt: Date }): Promise<{ url: string }>;
  } | null>;
};

export function createPublicImageHandler(dependencies: PublicImageDependencies) {
  return async (request: Request, context: RouteContext): Promise<Response> => {
    const { photoId } = await context.params;
    if (!isStrictUuid(photoId)) return notFound();
    const variant = new URL(request.url).searchParams.get("variant") === "thumbnail"
      ? "thumbnail"
      : "display";
    if (!(await dependencies.findAsset(photoId, variant))) return notFound();
    const signer = await dependencies.createSigner();
    if (!signer) return notFound();
    const currentPhoto = await dependencies.findAsset(photoId, variant);
    if (!currentPhoto) return notFound();
    const signed = await signer.signGet({
      objectKey: currentPhoto.objectKey,
      expiresAt: new Date(Date.now() + 600_000),
    });
    return new Response(null, { status: 307, headers: { Location: signed.url } });
  };
}

function notFound(): Response {
  return Response.json({ error: "照片不存在" }, { status: 404 });
}
