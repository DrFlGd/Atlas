import { useEffect } from 'react';
import type { VideoToolsStatus } from '../desktop';
import { importsOffered } from '../features';
import { useAtlas } from '../state/store';
import { sizeWords } from '../state/videoInfo';
import { getVideoTools, loadVideoTools, useVideoImport } from '../state/videoImport';

/**
 * The video tools (yt-dlp, FFmpeg and the optional Deno): each with what
 * it is for, its version, where it was found and its licence.
 */
export function VideoToolsList({ tools }: { tools: VideoToolsStatus }) {
  return (
    <ul className="video-tools" data-testid="video-tools">
      {tools.tools.map((tool) => (
        <li key={tool.id} className="video-tool" data-testid="video-tool" data-tool={tool.id}>
          <span className="video-tool-head">
            <strong>{tool.name}</strong>
            {tool.needed ? null : <span className="muted small"> (optional)</span>}
            <span className="muted small" data-testid="video-tool-version">
              {' · '}
              {tool.version
                ? `${tool.version}${tool.from === 'path' ? ', found on this computer' : ''}`
                : 'not here yet'}
            </span>
          </span>
          <span className="muted small">{tool.use}</span>
          <span className="muted small">
            Licence:{' '}
            <a href={tool.licenceUrl} target="_blank" rel="noopener noreferrer">
              {tool.licence}
            </a>
            {' · '}
            <a href={tool.home} target="_blank" rel="noopener noreferrer">
              its home page
            </a>
          </span>
          {tool.offered || tool.version ? null : (
            <span className="muted small">
              This app cannot get it for this computer: put it on the computer’s PATH and it is
              found there.
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Settings, "Video tools", in Atlas Importer: the tools, their versions
 * and licences, "Get video tools" and "Update video tools" (the latest
 * release of each, from its makers, checked against their checksums).
 */
export function VideoToolsSettings() {
  const imports = useAtlas(importsOffered);
  const tools = useVideoImport((s) => s.tools);
  const getting = useVideoImport((s) => s.gettingTools);
  useEffect(() => {
    if (imports) void loadVideoTools();
  }, [imports]);
  if (!__ATLAS_DOWNLOADS__ || !imports) return null;
  const own = tools?.tools.some((tool) => tool.from === 'tools') ?? false;
  const missing = tools?.tools.some((tool) => tool.needed && !tool.version) ?? true;
  const fetching = tools?.fetching ?? null;
  return (
    <section className="settings-group" aria-label="Video tools" data-testid="settings-video-tools">
      <h2 className="settings-group-title">Video tools</h2>
      <p className="muted small">
        A video guide is read with yt-dlp, a separate program, and its picture and sound are joined
        with FFmpeg; Deno, an optional extra, helps yt-dlp with some sites. This app gets them from
        their own releases, checks each against the checksums its makers publish, and keeps them in
        its own folder. A copy already on this computer’s PATH is used as it is.
      </p>
      {tools ? <VideoToolsList tools={tools} /> : null}
      {fetching ? (
        <p className="muted small" data-testid="video-tools-fetching">
          Getting {fetching.tool}: {sizeWords(fetching.done)}
          {fetching.total > 0 ? ` of ${sizeWords(fetching.total)}` : ''}
        </p>
      ) : null}
      <div className="row-actions wrap">
        {missing ? (
          <button
            type="button"
            className="button button-primary"
            data-testid="video-get-tools"
            disabled={getting}
            onClick={() => void getVideoTools(false)}
          >
            {getting ? 'Getting video tools…' : 'Get video tools'}
          </button>
        ) : null}
        <button
          type="button"
          className="button"
          data-testid="video-update-tools"
          disabled={getting || (!own && !missing)}
          title={own ? 'Downloads the latest release of each tool' : undefined}
          onClick={() => void getVideoTools(true)}
        >
          Update video tools
        </button>
      </div>
    </section>
  );
}
