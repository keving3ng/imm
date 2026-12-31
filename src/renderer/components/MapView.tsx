import { useEffect, useMemo, useState } from 'react';
import {
  buildTree,
  largestItems,
  visibleChildren,
  type Grouping,
  MONTHS,
  type LibraryMap,
  type MapNode,
  type MediaKind,
  type SizeMode,
} from '../../shared/libraryMap';
import { formatSize, sizeText } from '../formatSize';
import { squarify } from '../treemap';
import { Choice } from './Choice';

const FALLBACK_SIZE = { width: 900, height: 420 };
const LABEL_WIDTH = 56;
const NAME_HEIGHT = 26;
const SIZE_HEIGHT = 44;

function sizeLabel(node: MapNode, mode: SizeMode): string {
  const unknown = mode === 'cloud' ? node.cloudUnknown : node.localUnknown;
  return sizeText(node[mode], unknown);
}

function useElementSize() {
  const [size, setSize] = useState(FALLBACK_SIZE);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [size, setElement] as const;
}

function Treemap({ node, mode, onOpen }: { node: MapNode; mode: SizeMode; onOpen: (child: MapNode) => void }) {
  const [size, ref] = useElementSize();
  const children = useMemo(() => visibleChildren(node, mode).filter((child) => child[mode] > 0), [node, mode]);
  const tiles = squarify(children, (child) => child[mode], size.width, size.height);
  return (
    <div className="map-area" ref={ref}>
      {!tiles.length && <p className="map-empty">{node.count ? 'No known size to draw.' : 'Nothing here.'}</p>}
      {tiles.map(({ item, x, y, width, height }, index) => (
        <button
          key={`${index}-${item.name}`}
          type="button"
          className={item.children ? 'map-tile map-folder' : 'map-tile'}
          style={{ left: x, top: y, width, height }}
          aria-label={`${item.name}, ${sizeLabel(item, mode)}`}
          title={`${item.name}${item.detail ? `\n${item.detail}` : ''}\niCloud ${sizeLabel(item, 'cloud')}\nOn this Mac ${sizeLabel(item, 'local')}`}
          onClick={() => item.children && onOpen(item)}
        >
          {width > LABEL_WIDTH && height > NAME_HEIGHT && <b>{item.name}</b>}
          {width > LABEL_WIDTH && height > SIZE_HEIGHT && <span>{sizeLabel(item, mode)}</span>}
        </button>
      ))}
    </div>
  );
}

export interface MapSelection {
  kind?: MediaKind;
  period?: string;
}

function selectionOf(grouping: Grouping, trail: string[]): MapSelection | null {
  const [first, second] = trail;
  if (!first || first === 'Recently Deleted' || first === 'No date') return null;
  const month = (name: string) => String(MONTHS.indexOf(name) + 1).padStart(2, '0');
  if (grouping === 'date') return { period: second ? `${first}-${month(second)}` : first };
  return { kind: first as MediaKind, period: second };
}

export function MapView({ map, onChoose }: { map: LibraryMap; onChoose: (selection: MapSelection) => void }) {
  const [mode, setMode] = useState<SizeMode>('cloud');
  const [grouping, setGrouping] = useState<Grouping>('date');
  const [trail, setTrail] = useState<string[]>([]);
  const [shown, setShown] = useState<'videos' | 'all'>('videos');
  const tree = useMemo(() => buildTree(map.items, grouping), [map, grouping]);
  const largest = useMemo(() => largestItems(map.items, mode, shown === 'videos'), [map, mode, shown]);
  const path = [tree];
  for (const name of trail) {
    const next = path[path.length - 1].children?.find((child) => child.name === name);
    if (!next) break;
    path.push(next);
  }
  const current = path[path.length - 1];
  const selection = selectionOf(grouping, path.slice(1).map((node) => node.name));
  const unknown = mode === 'cloud' ? tree.cloudUnknown : tree.localUnknown;

  return (
    <>
      <header className="map-header">
        <div>
          <h2>
            {sizeLabel(tree, mode)} {mode === 'cloud' ? 'in iCloud Photos' : 'of originals on this Mac'}
          </h2>
          <p>
            {tree.count.toLocaleString()} items
            {unknown > 0 && ` · ${unknown.toLocaleString()} with an unknown size`}
          </p>
        </div>
        <div className="map-controls">
          <Choice label="Size" value={mode} onChange={setMode} options={[['cloud', 'In iCloud'], ['local', 'On this Mac']]} />
          <Choice
            label="Group by"
            value={grouping}
            onChange={(next) => {
              setGrouping(next);
              setTrail([]);
            }}
            options={[['date', 'Date'], ['kind', 'Kind']]}
          />
        </div>
      </header>
      <nav className="map-crumbs" aria-label="Map position">
        {path.map((node, depth) => (
          <button key={`${depth}-${node.name}`} type="button" onClick={() => setTrail(trail.slice(0, depth))}>
            {node.name}
          </button>
        ))}
        {selection && (
          <button type="button" className="map-choose" onClick={() => onChoose(selection)}>
            Choose from these
          </button>
        )}
      </nav>
      <Treemap node={current} mode={mode} onOpen={(child) => setTrail([...trail.slice(0, path.length - 1), child.name])} />
      <p className="map-note">
        Counts originals, edits, Live Photo videos and RAW files, including Hidden and Recently Deleted. Previews are not
        counted ({map.previewsIncomplete ? 'at least ' : ''}{formatSize(map.previewBytesOnMac)} on this Mac). Shared albums and Shared with You are left out
        {map.sharedExcluded > 0 && ` (${map.sharedExcluded.toLocaleString()} items)`}.
      </p>
      <div className="map-list-header">
        <h3>Largest</h3>
        <Choice label="Largest" value={shown} onChange={setShown} options={[['videos', 'Videos'], ['all', 'Everything']]} />
      </div>
      <table className="map-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Kind</th>
            <th>Date</th>
            <th>In iCloud</th>
            <th>On this Mac</th>
          </tr>
        </thead>
        <tbody>
          {largest.map((item, index) => (
            <tr key={`${index}-${item.name}`}>
              <td>{item.name}</td>
              <td>{item.place === 'deleted' ? `${item.kind}, deleted` : item.kind}</td>
              <td>{item.day ?? 'No date'}</td>
              <td>{sizeText(item.cloud, item.cloudUnknown)}</td>
              <td>{sizeText(item.local, item.localUnknown)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
