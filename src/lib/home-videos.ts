/** The home page video section, read from the `homePage` document. Hidden when it has no heading or videos. */
import { resolveContentImage, type SanityImageFields } from '~/lib/sanity/image';

export interface RawHomeVideos {
  videosTitle?: string;
  videosBody?: string;
  videos?: { title?: string; url?: string; length?: string; thumbnail?: SanityImageFields | null }[];
}

export interface HomeVideosData {
  title: string;
  body?: string;
  /** `id` is the YouTube video ID. */
  items: { id: string; title: string; length: string; image: string; imageAlt: string }[];
}

/** The video ID from a youtu.be, watch, embed or shorts link. */
function youtubeId(url?: string): string | undefined {
  return url?.match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/)([\w-]{11})(?![\w-])/)?.[1];
}

export function buildVideos(page: RawHomeVideos): HomeVideosData | undefined {
  const items = (page.videos ?? []).flatMap((video) => {
    const id = youtubeId(video.url);
    if (!id || !video.title) return [];
    const thumbnail = resolveContentImage(video.thumbnail);
    return [
      {
        id,
        title: video.title,
        length: video.length ?? '',
        image: thumbnail?.src ?? '',
        imageAlt: thumbnail?.alt ?? '',
      },
    ];
  });
  if (!page.videosTitle || items.length === 0) return undefined;
  return { title: page.videosTitle, body: page.videosBody, items };
}
