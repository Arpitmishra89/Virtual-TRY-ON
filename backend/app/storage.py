from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Protocol
from .models import GarmentRecord


class StorageAdapter(Protocol):
    """Storage contract for persisting and deleting generated garment assets."""

    def save_bytes(self, relative_key: str, data: bytes) -> str: ...

    def delete_key(self, relative_key: str) -> None: ...


class LocalStorageAdapter:
    """Stores textures and thumbnails under backend/storage/textures/ and serves /static URLs."""

    def __init__(self, textures_dir: Path, public_prefix: str = "/static/textures") -> None:
        self.textures_dir = textures_dir
        self.public_prefix = public_prefix.rstrip("/")
        self.textures_dir.mkdir(parents=True, exist_ok=True)

    def save_bytes(self, relative_key: str, data: bytes) -> str:
        safe_rel = Path(relative_key).as_posix().lstrip("/")
        target = (self.textures_dir / safe_rel).resolve()
        if not str(target).startswith(str(self.textures_dir.resolve())):
            raise ValueError("Invalid storage key path")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return f"{self.public_prefix}/{safe_rel}"

    def delete_key(self, relative_key: str) -> None:
        safe_rel = Path(relative_key).as_posix().lstrip("/")
        target = (self.textures_dir / safe_rel).resolve()
        if not str(target).startswith(str(self.textures_dir.resolve())):
            return
        if target.exists() and target.is_file():
            target.unlink()
            # Clean empty garment directory if removed
            parent = target.parent
            if parent != self.textures_dir.resolve() and not any(parent.iterdir()):
                parent.rmdir()


class S3StorageAdapter:
    """
    Interface stub for future S3/CDN object storage deployment.
    Wire boto3 client upload/delete when deploying outside single-node local storage.
    """

    def save_bytes(self, relative_key: str, data: bytes) -> str:
        raise NotImplementedError("S3StorageAdapter requires production bucket configuration")

    def delete_key(self, relative_key: str) -> None:
        raise NotImplementedError("S3StorageAdapter requires production bucket configuration")


class CatalogStore:
    """Lightweight JSON-backed catalog repository for processed merchant garments."""

    def __init__(self, catalog_path: Path) -> None:
        self.catalog_path = catalog_path
        self.catalog_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()

    def list_records(self) -> list[GarmentRecord]:
        with self._lock:
            return self._read_all_unlocked()

    def add_record(self, record: GarmentRecord) -> GarmentRecord:
        with self._lock:
            records = self._read_all_unlocked()
            records.insert(0, record)
            self._write_all_unlocked(records)
            return record

    def get_record(self, garment_id: str) -> GarmentRecord | None:
        with self._lock:
            return next((r for r in self._read_all_unlocked() if r.id == garment_id), None)

    def delete_record(self, garment_id: str) -> GarmentRecord | None:
        with self._lock:
            records = self._read_all_unlocked()
            remaining: list[GarmentRecord] = []
            removed: GarmentRecord | None = None
            for rec in records:
                if rec.id == garment_id and removed is None:
                    removed = rec
                else:
                    remaining.append(rec)
            if removed is not None:
                self._write_all_unlocked(remaining)
            return removed

    def _read_all_unlocked(self) -> list[GarmentRecord]:
        if not self.catalog_path.exists():
            return []
        raw = self.catalog_path.read_text(encoding="utf-8").strip()
        if not raw:
            return []
        items = json.loads(raw)
        return [GarmentRecord.model_validate(item) for item in items]

    def _write_all_unlocked(self, records: list[GarmentRecord]) -> None:
        payload = [rec.model_dump(mode="json") for rec in records]
        tmp_path = self.catalog_path.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        tmp_path.replace(self.catalog_path)

