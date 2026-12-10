import type { PackData } from './files';
import { parseId } from './ids';
import type { Scene } from './scene';

/** A problem found in a pack, located by a dotted path such as `locations[3].categoryId`. */
export interface PackIssue {
  path: string;
  message: string;
}

/**
 * Checks the rules a per-file schema cannot see: ids are unique and belong to
 * the pack's game, references point at existing content of the right kind,
 * coordinates (of locations, region outlines and region centres) fall inside
 * their map, and each tile pyramid matches its map.
 * Returns an empty array for a consistent pack.
 */
export function checkPackIntegrity(pack: PackData): PackIssue[] {
  const issues: PackIssue[] = [];
  const report = (path: string, message: string) => issues.push({ path, message });
  const { gameId } = pack.manifest;

  const allIds = new Set<string>();
  const collections = [
    ['maps', pack.maps],
    ['layers', pack.layers],
    ['regions', pack.regions],
    ['categoryGroups', pack.categoryGroups],
    ['categories', pack.categories],
    ['locations', pack.locations],
    ['entities', pack.entities],
    ['checklists', pack.checklists],
    ['checklistItems', pack.checklistItems],
    ['guides', pack.guides],
    ['links', pack.links],
    ['presets', pack.presets],
    ['sections', pack.sections ?? []],
    ['pictures', pack.pictures ?? []],
    ['routes', pack.routes ?? []],
    ['videos', pack.videos ?? []],
  ] as const;

  for (const [name, items] of collections) {
    items.forEach((item, index) => {
      const path = `${name}[${index}].id`;
      if (allIds.has(item.id)) report(path, `duplicate id ${item.id}`);
      allIds.add(item.id);
      if (parseId(item.id)?.gameId !== gameId) {
        report(path, `id ${item.id} does not start with the pack's gameId "${gameId}:"`);
      }
    });
  }

  const maps = new Map(pack.maps.map((m) => [m.id, m]));
  const layers = new Map(pack.layers.map((l) => [l.id, l]));
  const regions = new Map(pack.regions.map((r) => [r.id, r]));
  const groups = new Set(pack.categoryGroups.map((g) => g.id));
  const categories = new Set(pack.categories.map((c) => c.id));
  const locations = new Set(pack.locations.map((l) => l.id));
  const entities = new Set(pack.entities.map((e) => e.id));
  const checklists = new Set(pack.checklists.map((c) => c.id));
  const guides = new Set(pack.guides.map((g) => g.id));
  const pictures = new Set((pack.pictures ?? []).map((p) => p.id));

  const expect = (ok: boolean, path: string, message: string) => {
    if (!ok) report(path, message);
  };
  const refs = (ids: readonly string[], known: Set<string>, path: string, what: string) => {
    ids.forEach((id, i) => {
      expect(known.has(id), `${path}[${i}]`, `unknown ${what} ${id}`);
    });
  };

  pack.layers.forEach((layer, i) => {
    const map = maps.get(layer.mapId);
    if (!map) {
      report(`layers[${i}].mapId`, `unknown map ${layer.mapId}`);
      return;
    }
    const longest = Math.max(map.width, map.height);
    const covered = layer.tileSize * 2 ** layer.maxZoom;
    const coveredBelow = layer.maxZoom === 0 ? 0 : covered / 2;
    expect(
      covered >= longest && coveredBelow < longest,
      `layers[${i}].maxZoom`,
      `maxZoom ${layer.maxZoom} with tileSize ${layer.tileSize} does not match a ${map.width}x${map.height} map ` +
        `(expected ${Math.max(0, Math.ceil(Math.log2(longest / layer.tileSize)))})`,
    );
  });

  pack.layers.forEach((layer, i) => {
    if (layer.heights && !(layer.heights[0] <= layer.heights[1])) {
      report(`layers[${i}].heights`, `heights [${layer.heights.join(', ')}] are not lowest first`);
    }
  });

  const sceneFiles = new Map<string, string>();
  pack.maps.forEach((map, i) => {
    if (!map.scene) return;
    const path = `maps[${i}].scene`;
    expect(
      map.worldTransform !== undefined,
      path,
      `map ${map.id} has a scene but no worldTransform to line it up with`,
    );
    checkScene(map.scene, path, sceneFiles, report);
  });

  pack.regions.forEach((region, i) => {
    const map = maps.get(region.mapId);
    if (!map) {
      report(`regions[${i}].mapId`, `unknown map ${region.mapId}`);
    } else {
      const inside = ([x, y]: readonly [number, number], path: string) => {
        expect(
          x >= 0 && y >= 0 && x <= map.width && y <= map.height,
          path,
          `point (${x}, ${y}) lies outside ${map.id}`,
        );
      };
      region.polygon?.forEach((point, p) => {
        inside(point, `regions[${i}].polygon[${p}]`);
      });
      if (region.center) inside(region.center, `regions[${i}].center`);
    }
    if (region.parentId !== null) {
      const parent = regions.get(region.parentId);
      if (!parent) report(`regions[${i}].parentId`, `unknown region ${region.parentId}`);
      else
        expect(
          parent.mapId === region.mapId,
          `regions[${i}].parentId`,
          `parent region ${parent.id} is on a different map`,
        );
    }
  });

  pack.categories.forEach((category, i) => {
    expect(
      groups.has(category.groupId),
      `categories[${i}].groupId`,
      `unknown category group ${category.groupId}`,
    );
  });

  pack.locations.forEach((loc, i) => {
    const path = `locations[${i}]`;
    const map = maps.get(loc.mapId);
    if (!map) {
      report(`${path}.mapId`, `unknown map ${loc.mapId}`);
    } else {
      expect(
        loc.x >= 0 && loc.y >= 0 && loc.x <= map.width && loc.y <= map.height,
        path,
        `point (${loc.x}, ${loc.y}) lies outside ${map.id}`,
      );
    }
    const layer = layers.get(loc.layerId);
    if (!layer) report(`${path}.layerId`, `unknown layer ${loc.layerId}`);
    else
      expect(
        layer.mapId === loc.mapId,
        `${path}.layerId`,
        `layer ${layer.id} is on a different map`,
      );
    expect(
      categories.has(loc.categoryId),
      `${path}.categoryId`,
      `unknown category ${loc.categoryId}`,
    );
    if (loc.regionId !== null) {
      const region = regions.get(loc.regionId);
      if (!region) report(`${path}.regionId`, `unknown region ${loc.regionId}`);
      else
        expect(
          region.mapId === loc.mapId,
          `${path}.regionId`,
          `region ${region.id} is on a different map`,
        );
    }
    refs(loc.entityIds, entities, `${path}.entityIds`, 'entity');
    refs(
      (loc.photos ?? []).map((photo) => photo.picture),
      pictures,
      `${path}.photos`,
      'picture',
    );
    if (loc.guideId !== null)
      expect(guides.has(loc.guideId), `${path}.guideId`, `unknown guide ${loc.guideId}`);
  });

  pack.categories.forEach((category, i) => {
    if (category.picture !== undefined) {
      expect(
        pictures.has(category.picture),
        `categories[${i}].picture`,
        `unknown picture ${category.picture}`,
      );
    }
  });

  pack.checklistItems.forEach((item, i) => {
    const path = `checklistItems[${i}]`;
    expect(
      checklists.has(item.checklistId),
      `${path}.checklistId`,
      `unknown checklist ${item.checklistId}`,
    );
    refs(item.locationIds, locations, `${path}.locationIds`, 'location');
    refs(item.entityIds, entities, `${path}.entityIds`, 'entity');
    refs(
      (item.photos ?? []).map((photo) => photo.picture),
      pictures,
      `${path}.photos`,
      'picture',
    );
  });

  pack.guides.forEach((guide, i) => {
    refs(guide.locationIds, locations, `guides[${i}].locationIds`, 'location');
  });

  pack.links.forEach((link, i) => {
    expect(allIds.has(link.fromId), `links[${i}].fromId`, `unknown id ${link.fromId}`);
    expect(allIds.has(link.toId), `links[${i}].toId`, `unknown id ${link.toId}`);
  });

  pack.presets.forEach((preset, i) => {
    refs(preset.categoryIds, categories, `presets[${i}].categoryIds`, 'category');
  });

  (pack.routes ?? []).forEach((route, i) => {
    route.steps.forEach((step, k) => {
      const path = `routes[${i}].steps[${k}]`;
      const map = maps.get(step.mapId);
      if (!map) {
        report(`${path}.mapId`, `unknown map ${step.mapId}`);
        return;
      }
      const inside = (x: number, y: number) =>
        x >= 0 && y >= 0 && x <= map.width && y <= map.height;
      expect(inside(step.x, step.y), path, `point (${step.x}, ${step.y}) lies outside ${map.id}`);
      step.via?.forEach(([x, y], c) => {
        expect(inside(x, y), `${path}.via[${c}]`, `point (${x}, ${y}) lies outside ${map.id}`);
      });
      if (step.locationId !== undefined) {
        expect(
          locations.has(step.locationId),
          `${path}.locationId`,
          `unknown location ${step.locationId}`,
        );
      }
    });
  });

  checkContents(pack, guides, report);

  const home = pack.manifest.homePage;
  if (home !== undefined) {
    expect(guides.has(home), 'manifest.homePage', `unknown guide ${home}`);
  }

  for (const [from, to] of Object.entries(pack.manifest.idMigrations)) {
    const path = `manifest.idMigrations["${from}"]`;
    expect(!allIds.has(from), path, `migrated id ${from} is still in use`);
    expect(allIds.has(to), path, `migration target ${to} does not exist`);
  }

  return issues;
}

/**
 * A map's scene: each cell's id once, its bounds a square with its lowest
 * corner first, its heights lowest first, its levels of detail each once
 * and finest first, with no more triangles than the level before when both
 * say, and every file named once in the whole pack (also not by case).
 */
function checkScene(
  scene: Scene,
  path: string,
  files: Map<string, string>,
  report: (path: string, message: string) => void,
): void {
  const ordered = (range: readonly [number, number] | undefined, at: string) => {
    if (range && !(range[0] <= range[1])) {
      report(at, `heights [${range.join(', ')}] are not lowest first`);
    }
  };
  const file = (name: string, at: string) => {
    const key = name.toLowerCase();
    const first = files.get(key);
    if (first !== undefined) report(at, `${name} is also named at ${first}`);
    else files.set(key, at);
  };
  ordered(scene.heights, `${path}.heights`);
  if (scene.neighbours) file(scene.neighbours, `${path}.neighbours`);
  const ids = new Set<string>();
  scene.cells.forEach((cell, c) => {
    const at = `${path}.cells[${c}]`;
    if (ids.has(cell.id)) report(`${at}.id`, `cell id ${cell.id} is used twice`);
    ids.add(cell.id);
    const [minX, minY, maxX, maxY] = cell.bounds;
    const width = maxX - minX;
    const height = maxY - minY;
    if (!(width > 0 && height > 0)) {
      report(`${at}.bounds`, 'bounds must be [minX, minY, maxX, maxY] with min below max');
    } else if (Math.abs(width - height) > 1e-6 * Math.max(width, height)) {
      report(`${at}.bounds`, `cell ${cell.id} is ${width} by ${height}, not a square`);
    }
    ordered(cell.heights, `${at}.heights`);
    cell.lods.forEach((lod, l) => {
      const lodAt = `${at}.lods[${l}]`;
      const before = cell.lods[l - 1];
      if (before && !(lod.level > before.level)) {
        report(`${lodAt}.level`, 'levels of detail must be listed finest first, each once');
      }
      if (
        before?.triangles !== undefined &&
        lod.triangles !== undefined &&
        lod.triangles > before.triangles
      ) {
        report(
          `${lodAt}.triangles`,
          `level ${lod.level} has more triangles than level ${before.level}`,
        );
      }
      file(lod.file, `${lodAt}.file`);
    });
  });
}

/**
 * The contents and the pictures: every item of a section is a guide or a
 * section of the pack, a section is listed by one section at most and never
 * inside itself, and no two pictures share a file (also not by case, so the
 * pack folder works on every system).
 */
function checkContents(
  pack: PackData,
  guides: ReadonlySet<string>,
  report: (path: string, message: string) => void,
): void {
  const sections = pack.sections ?? [];
  const byId = new Map(sections.map((section) => [section.id, section]));
  const parentOf = new Map<string, string>();
  sections.forEach((section, i) => {
    section.items.forEach((item, k) => {
      const path = `sections[${i}].items[${k}]`;
      if (parseId(item)?.kind === 'guide') {
        if (!guides.has(item)) report(path, `unknown guide ${item}`);
        return;
      }
      if (!byId.has(item)) report(path, `unknown section ${item}`);
      else if (parentOf.has(item))
        report(path, `section ${item} is listed by more than one section`);
      else parentOf.set(item, section.id);
    });
  });
  // A section inside itself, however deep, is never reached from the top.
  sections.forEach((section, i) => {
    const seen = new Set<string>([section.id]);
    for (let at = parentOf.get(section.id); at !== undefined; at = parentOf.get(at)) {
      if (seen.has(at)) {
        report(`sections[${i}]`, `section ${section.id} is inside itself`);
        return;
      }
      seen.add(at);
    }
  });

  // A picture's smaller copy for pages has a file of its own too.
  const files = new Map<string, number>();
  const named = (pack.pictures ?? []).flatMap((picture, i) => [
    { file: picture.file, i, path: `pictures[${i}].file` },
    ...(picture.pageCopy
      ? [{ file: picture.pageCopy.file, i, path: `pictures[${i}].pageCopy.file` }]
      : []),
  ]);
  for (const { file, i, path } of named) {
    const key = file.toLowerCase();
    const first = files.get(key);
    if (first !== undefined) {
      report(path, `${file} is also a file of pictures[${first}]`);
    } else files.set(key, i);
  }
  checkVideos(pack, report);
}

/**
 * The videos: each page's video is a video of the pack, shown by one page
 * at most; a poster is a picture of the pack; chapters are in order; no
 * two files of the videos share a name (also not by case); a video whose
 * file is not kept says why; an address pages link to a video by
 * (`pageLinks`) leads to one video.
 */
function checkVideos(pack: PackData, report: (path: string, message: string) => void): void {
  const videos = pack.videos ?? [];
  const ids = new Set(videos.map((video) => video.id));
  const pictures = new Set((pack.pictures ?? []).map((picture) => picture.id));
  const shownBy = new Map<string, string>();
  pack.guides.forEach((guide, i) => {
    if (!guide.video) return;
    const path = `guides[${i}].video`;
    if (!ids.has(guide.video)) report(path, `unknown video ${guide.video}`);
    else if (shownBy.has(guide.video)) {
      report(path, `video ${guide.video} is also the video of ${shownBy.get(guide.video)}`);
    } else shownBy.set(guide.video, guide.id);
  });
  const files = new Map<string, string>();
  const linkedBy = new Map<string, string>();
  videos.forEach((video, i) => {
    const at = `videos[${i}]`;
    (video.pageLinks ?? []).forEach((address, k) => {
      const first = linkedBy.get(address);
      if (first !== undefined && first !== video.id) {
        report(`${at}.pageLinks[${k}]`, `pages link to ${first} by ${address} already`);
      } else linkedBy.set(address, video.id);
    });
    if (video.poster && !pictures.has(video.poster)) {
      report(`${at}.poster`, `unknown picture ${video.poster}`);
    }
    if (!video.file && !video.notKept) report(`${at}.notKept`, 'a video without its file says why');
    if (video.file && video.notKept) report(`${at}.notKept`, 'a video with its file is kept');
    (video.chapters ?? []).forEach((chapter, k) => {
      const previous = video.chapters?.[k - 1];
      if (previous && chapter.start < previous.start) {
        report(`${at}.chapters[${k}].start`, 'chapters are in order of their start');
      }
      if (chapter.end !== undefined && chapter.end < chapter.start) {
        report(`${at}.chapters[${k}].end`, 'a chapter ends after it starts');
      }
    });
    const named = [
      ...(video.file ? [{ file: video.file, path: `${at}.file` }] : []),
      ...(video.subtitles ?? []).map((subtitle, k) => ({
        file: subtitle.file,
        path: `${at}.subtitles[${k}].file`,
      })),
    ];
    for (const { file, path } of named) {
      const key = file.toLowerCase();
      const first = files.get(key);
      if (first !== undefined) report(path, `${file} is also the file of ${first}`);
      else files.set(key, path);
    }
  });
}
