import { LAYOUTS, type DriveCheck, type Layout } from '../../shared/move';
import { formatSize } from '../formatSize';

interface Props {
  drive: DriveCheck | null;
  layout: Layout;
  onChooseDrive: () => void;
  onChangeLayout: () => void;
}

export function DriveChoice({ drive, layout, onChooseDrive, onChangeLayout }: Props) {
  return (
    <section aria-label="Drive">
      <h2>Drive for the copies</h2>
      <button type="button" className={drive && !drive.problem ? 'icon-btn' : 'primary-btn'} onClick={onChooseDrive}>
        {drive ? 'Choose a different folder…' : 'Choose a folder on the drive…'}
      </button>
      {drive?.problem && <p role="alert">{drive.problem}</p>}
      {drive && !drive.problem && (
        <p className="map-note">
          {drive.volumeName}, {formatSize(drive.freeBytes)} free. {drive.folder}. {LAYOUTS.find((option) => option.id === layout)?.label}{' '}
          <button type="button" className="link-btn" onClick={onChangeLayout}>
            Change layout
          </button>
        </p>
      )}
    </section>
  );
}
