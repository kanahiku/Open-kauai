/** Opens video cards in a shared pop-up. The YouTube player only exists while the pop-up is open. */
export function initVideoDialog(): void {
  document.querySelectorAll<HTMLElement>('[data-videos]').forEach((section) => {
    if (section.dataset.ready) return;
    const dialog = section.querySelector<HTMLDialogElement>('[data-video-dialog]');
    const frame = section.querySelector<HTMLElement>('[data-video-frame]');
    const heading = section.querySelector<HTMLElement>('[data-video-heading]');
    if (!dialog || !frame || !heading) return;
    section.dataset.ready = 'true';

    const open = (id: string, title: string) => {
      const player = document.createElement('iframe');
      player.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&playsinline=1`;
      player.title = title;
      player.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
      player.allowFullscreen = true;
      // YouTube refuses to play embeds that send no referrer.
      player.referrerPolicy = 'strict-origin-when-cross-origin';
      player.className = 'block size-full border-0';
      heading.textContent = title;
      frame.replaceChildren(player);
      dialog.showModal();
      document.documentElement.style.overflow = 'hidden';
    };

    section.querySelectorAll<HTMLAnchorElement>('[data-video-id]').forEach((card) => {
      card.addEventListener('click', (event) => {
        // Let people open the video in a new tab if they ask for one.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        open(card.dataset.videoId ?? '', card.dataset.videoTitle ?? '');
      });
    });

    section.querySelector('[data-video-close]')?.addEventListener('click', () => dialog.close());
    // A click on the dialog element itself is a click on the backdrop.
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    // Runs for the button, the backdrop and Escape. Removing the player stops the sound.
    dialog.addEventListener('close', () => {
      frame.replaceChildren();
      document.documentElement.style.overflow = '';
    });
  });
}
