import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const library = path.resolve(import.meta.dirname, '../dist-self-check');
const database = path.join(library, 'database/Photos.sqlite');

fs.rmSync(library, { recursive: true, force: true });
fs.mkdirSync(path.join(library, 'database'), { recursive: true });
fs.mkdirSync(path.join(library, 'originals/A'), { recursive: true });
fs.mkdirSync(path.join(library, 'resources/derivatives/A'), { recursive: true });
fs.writeFileSync(path.join(library, 'originals/A/AAA.jpeg'), 'made-up photo');
fs.copyFileSync(path.resolve(import.meta.dirname, '../build/self-check-preview.jpg'), path.join(library, 'resources/derivatives/A/BBB_1_105_c.jpeg'));
fs.copyFileSync(path.resolve(import.meta.dirname, '../build/self-check-video.mp4'), path.join(library, 'originals/A/CCC.mp4'));
execFileSync('/usr/bin/sqlite3', ['-init', '/dev/null', database, `
  CREATE TABLE ZASSET (Z_PK INTEGER PRIMARY KEY, ZUUID, ZFILENAME, ZDIRECTORY, ZAVALANCHEUUID, ZKIND, ZKINDSUBTYPE, ZDATECREATED, ZFAVORITE, ZTRASHEDSTATE, ZADJUSTMENTSSTATE, ZBUNDLESCOPE);
  CREATE TABLE ZADDITIONALASSETATTRIBUTES (Z_PK INTEGER PRIMARY KEY, ZASSET, ZORIGINALFILENAME, ZORIGINALFILESIZE, ZTIMEZONEOFFSET);
  CREATE TABLE ZINTERNALRESOURCE (Z_PK INTEGER PRIMARY KEY, ZASSET, ZRESOURCETYPE, ZDATASTORESUBTYPE, ZVERSION, ZLOCALAVAILABILITY, ZDATALENGTH);
  CREATE TABLE ZGENERICALBUM (Z_PK INTEGER PRIMARY KEY, ZTITLE, ZKIND, ZTRASHEDSTATE);
  CREATE TABLE Z_32ASSETS (Z_32ALBUMS, Z_3ASSETS);
  INSERT INTO ZASSET VALUES (1, 'AAA', 'AAA.jpeg', 'A', NULL, 0, 0, 808488000, 0, 0, 0, 0), (2, 'BBB', 'BBB.jpeg', 'A', NULL, 0, 0, 808488000, 0, 0, 0, 0), (3, 'CCC', 'CCC.mp4', 'A', NULL, 1, 0, 808488000, 0, 0, 0, 0);
  INSERT INTO ZADDITIONALASSETATTRIBUTES VALUES (1, 1, 'IMG_0001.JPG', 13, 0), (2, 2, 'IMG_0002.JPG', 12, 0), (3, 3, 'IMG_0003.MP4', 11, 0);
  INSERT INTO ZINTERNALRESOURCE VALUES (1, 1, 0, 1, 0, 1, 13), (2, 2, 0, 1, 0, -1, 12), (3, 3, 1, 1, 0, 1, 11);`]);
