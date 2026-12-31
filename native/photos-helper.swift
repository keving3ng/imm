import CryptoKit
import DiskArbitration
import Foundation
import Photos

struct Failure: Error {
    let message: String
    var code: Int32 = 0
}

func emit(_ value: Any) {
    guard let data = try? JSONSerialization.data(withJSONObject: value),
          let line = String(data: data, encoding: .utf8) else { return }
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

func readIds() throws -> [String] {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard let ids = try JSONSerialization.jsonObject(with: data) as? [String] else {
        throw Failure(message: "expected a list of ids")
    }
    return ids
}

func authorize() throws {
    try requirePhotos()
    let done = DispatchSemaphore(value: 0)
    var status = PHAuthorizationStatus.notDetermined
    PHPhotoLibrary.requestAuthorization(for: .readWrite) { result in
        status = result
        done.signal()
    }
    done.wait()
    guard status == .authorized else {
        throw Failure(message: "imm (iCloud Media Mover) needs full access to Photos. Turn it on in System Settings, Privacy & Security, Photos.")
    }
}

func localIdentifier(_ id: String) -> String { id + "/L0/001" }

func fetch(_ ids: [String]) -> [String: PHAsset] {
    let options = PHFetchOptions()
    options.includeHiddenAssets = true
    options.includeAllBurstAssets = true
    options.includeAssetSourceTypes = [.typeUserLibrary]
    let result = PHAsset.fetchAssets(withLocalIdentifiers: ids.map(localIdentifier), options: options)
    var found: [String: PHAsset] = [:]
    result.enumerateObjects { asset, _, _ in
        found[String(asset.localIdentifier.split(separator: "/")[0])] = asset
    }
    return found
}

func typeName(_ type: PHAssetResourceType) -> String {
    switch type {
    case .photo: return "photo"
    case .video: return "video"
    case .audio: return "audio"
    case .alternatePhoto: return "alternatePhoto"
    case .fullSizePhoto: return "editedPhoto"
    case .fullSizeVideo: return "editedVideo"
    case .adjustmentData: return "adjustmentData"
    case .adjustmentBasePhoto: return "basePhoto"
    case .pairedVideo: return "pairedVideo"
    case .fullSizePairedVideo: return "editedPairedVideo"
    case .adjustmentBasePairedVideo: return "basePairedVideo"
    case .adjustmentBaseVideo: return "baseVideo"
    default: return "other\(type.rawValue)"
    }
}

func albums(of asset: PHAsset) -> [String] {
    var names: [String] = []
    PHAssetCollection.fetchAssetCollectionsContaining(asset, with: .album, options: nil).enumerateObjects { album, _, _ in
        if let title = album.localizedTitle { names.append(title) }
    }
    return names
}

func describe(_ id: String, _ asset: PHAsset) -> [String: Any] {
    let dates = ISO8601DateFormatter()
    dates.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    var info: [String: Any] = [
        "id": id,
        "modified": asset.modificationDate.map { dates.string(from: $0) } ?? "",
        "created": asset.creationDate.map { dates.string(from: $0) } ?? "",
        "resources": PHAssetResource.assetResources(for: asset).map { typeName($0.type) + ":" + $0.originalFilename }.sorted(),
        "albums": albums(of: asset),
        "favorite": asset.isFavorite,
        "adjusted": asset.hasAdjustments,
        "live": asset.mediaSubtypes.contains(.photoLive),
        "canDelete": asset.canPerform(.delete),
        "burst": asset.burstIdentifier != nil,
    ]
    if let place = asset.location {
        info["latitude"] = place.coordinate.latitude
        info["longitude"] = place.coordinate.longitude
    }
    return info
}

func export(_ id: String, to folder: URL) throws {
    guard let asset = fetch([id])[id] else { throw Failure(message: "Photos no longer has this item") }
    let resources = PHAssetResource.assetResources(for: asset)
    if resources.isEmpty { throw Failure(message: "Photos returned no files for this item") }
    var files: [[String: String]] = []
    for (index, resource) in resources.enumerated() {
        let target = folder.appendingPathComponent("\(index)")
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true
        options.progressHandler = { value in emit(["progress": (Double(index) + value) / Double(resources.count)]) }
        let done = DispatchSemaphore(value: 0)
        var failed: Error?
        PHAssetResourceManager.default().writeData(for: resource, toFile: target, options: options) { error in
            failed = error
            done.signal()
        }
        done.wait()
        if let error = failed { throw Failure(message: "Photos could not provide a file: \(error.localizedDescription)") }
        files.append(["path": target.path, "name": resource.originalFilename, "type": typeName(resource.type)])
    }
    emit(["result": files])
}

func delete(_ ids: [String]) throws {
    let assets = Array(fetch(ids).values)
    var declined = false
    do {
        try PHPhotoLibrary.shared().performChangesAndWait {
            PHAssetChangeRequest.deleteAssets(assets as NSArray)
        }
    } catch let error as NSError {
        if error.domain == PHPhotosErrorDomain && error.code == PHPhotosError.userCancelled.rawValue {
            declined = true
        } else {
            throw Failure(message: "Photos did not remove the items: \(error.localizedDescription)")
        }
    }
    let remaining = fetch(ids)
    emit(["result": ["deleted": declined ? [] : ids.filter { remaining[$0] == nil }, "declined": declined]])
}

func isDiskImage(_ root: URL) -> Bool {
    guard let session = DASessionCreate(kCFAllocatorDefault),
          let disk = DADiskCreateFromVolumePath(kCFAllocatorDefault, session, root as CFURL),
          let info = DADiskCopyDescription(disk) as? [String: Any],
          let transport = info[kDADiskDescriptionDeviceProtocolKey as String] as? String else { return false }
    return transport == "Virtual Interface" || transport == "Disk Image"
}

func volume(_ path: String) throws {
    let url = URL(fileURLWithPath: path)
    let values = try url.resourceValues(forKeys: [.volumeUUIDStringKey, .volumeURLKey, .volumeIsInternalKey, .volumeIsReadOnlyKey, .volumeAvailableCapacityKey, .volumeNameKey, .volumeIsEjectableKey])
    guard let uuid = values.volumeUUIDString, let root = values.volume else {
        throw Failure(message: "This drive has no identity macOS can check")
    }
    emit(["result": [
        "uuid": uuid,
        "mount": root.path,
        "name": values.volumeName ?? root.lastPathComponent,
        "internal": values.volumeIsInternal ?? (values.volumeIsEjectable != true),
        "virtual": isDiskImage(root),
        "readOnly": values.volumeIsReadOnly ?? true,
        "free": values.volumeAvailableCapacity ?? 0,
    ] as [String: Any]])
}

func systemFailure() -> Failure { Failure(message: String(cString: strerror(errno)), code: errno) }

func copy(_ source: String, to target: String) throws {
    let input = open(source, O_RDONLY | O_NOFOLLOW)
    if input < 0 { throw systemFailure() }
    defer { close(input) }
    let output = open(target, O_WRONLY | O_CREAT | O_EXCL, 0o644)
    if output < 0 { throw systemFailure() }
    defer { close(output) }
    _ = fcntl(output, F_NOCACHE, 1)
    var buffer = [UInt8](repeating: 0, count: 4 << 20)
    while true {
        let count = read(input, &buffer, buffer.count)
        if count < 0 { throw systemFailure() }
        if count == 0 { break }
        var written = 0
        while written < count {
            let result = buffer.withUnsafeBytes { write(output, $0.baseAddress!.advanced(by: written), count - written) }
            if result < 0 { throw systemFailure() }
            written += result
        }
    }
    if fcntl(output, F_FULLFSYNC) < 0 && fsync(output) < 0 { throw systemFailure() }
    emit(["result": true])
}

func requirePhotos() throws {
    if ProcessInfo.processInfo.environment["ICLOUD_MOVER_NO_PHOTOS"] != nil {
        throw Failure(message: "Photos access is turned off for tests")
    }
}

func hash(_ path: String) throws {
    let descriptor = open(path, O_RDONLY | O_NOFOLLOW)
    if descriptor < 0 { throw systemFailure() }
    defer { close(descriptor) }
    _ = fcntl(descriptor, F_NOCACHE, 1)
    var digest = SHA256()
    var buffer = [UInt8](repeating: 0, count: 4 << 20)
    while true {
        let count = read(descriptor, &buffer, buffer.count)
        if count < 0 { throw systemFailure() }
        if count == 0 { break }
        digest.update(data: Data(buffer[0..<count]))
    }
    emit(["result": digest.finalize().map { String(format: "%02x", $0) }.joined()])
}

do {
    let arguments = Array(CommandLine.arguments.dropFirst())
    switch arguments.first {
    case "inspect":
        try authorize()
        let found = fetch(try readIds())
        emit(["result": found.map { describe($0.key, $0.value) }])
    case "export" where arguments.count == 3:
        try authorize()
        try export(arguments[1], to: URL(fileURLWithPath: arguments[2], isDirectory: true))
    case "delete":
        try authorize()
        try delete(try readIds())
    case "volume" where arguments.count == 2:
        try volume(arguments[1])
    case "copy" where arguments.count == 3:
        try copy(arguments[1], to: arguments[2])
    case "hash" where arguments.count == 2:
        try hash(arguments[1])
    default:
        throw Failure(message: "unknown command")
    }
} catch let failure as Failure {
    emit(["error": failure.message, "code": Int(failure.code)])
    exit(1)
} catch {
    emit(["error": error.localizedDescription])
    exit(1)
}
