package com.chouaibe.ckplay;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/**
 * Sandboxed ContentProvider for handing downloaded APK files safely to Android's
 * native PackageInstaller via content:// URIs (Android 7.0 - Android 15+).
 */
public class ApkFileProvider extends ContentProvider {

    public static final String AUTHORITY = "com.chouaibe.ckplay.apkprovider";
    public static final String MIME_APK = "application/vnd.android.package-archive";

    public static File getApkCacheDir(Context context) {
        File dir = new File(context.getCacheDir(), "apks");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    public static String sanitizeFileName(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return "app-install.apk";
        }
        String base = raw.trim();
        int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
        if (slash >= 0) {
            base = base.substring(slash + 1);
        }
        base = base.replaceAll("[^a-zA-Z0-9._-]", "-");
        if (base.isEmpty() || base.equals(".") || base.equals("..")) {
            base = "app-install.apk";
        }
        if (!base.toLowerCase().endsWith(".apk")) {
            base = base + ".apk";
        }
        return base;
    }

    public static Uri getUriForApk(String fileName) {
        return new Uri.Builder()
                .scheme("content")
                .authority(AUTHORITY)
                .appendPath(sanitizeFileName(fileName))
                .build();
    }

    private File resolveApkFile(Uri uri) throws FileNotFoundException {
        Context ctx = getContext();
        if (ctx == null || uri == null) {
            throw new FileNotFoundException("Invalid context or URI");
        }
        String seg = uri.getLastPathSegment();
        if (seg == null || seg.isEmpty()) {
            throw new FileNotFoundException("Missing APK filename");
        }
        File dir = getApkCacheDir(ctx);
        File target = new File(dir, sanitizeFileName(seg));
        try {
            String dirCanon = dir.getCanonicalPath();
            String fileCanon = target.getCanonicalPath();
            if (!fileCanon.startsWith(dirCanon + File.separator)) {
                throw new FileNotFoundException("Blocked path traversal");
            }
        } catch (IOException e) {
            throw new FileNotFoundException("Path validation failed");
        }
        if (!target.exists() || !target.isFile()) {
            throw new FileNotFoundException("APK not found: " + target.getName());
        }
        return target;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public String getType(Uri uri) {
        return MIME_APK;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File file = resolveApkFile(uri);
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        try {
            File file = resolveApkFile(uri);
            String[] cols = (projection != null && projection.length > 0)
                    ? projection
                    : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) {
                    row[i] = file.getName();
                } else if (OpenableColumns.SIZE.equals(cols[i])) {
                    row[i] = file.length();
                } else {
                    row[i] = null;
                }
            }
            MatrixCursor cursor = new MatrixCursor(cols, 1);
            cursor.addRow(row);
            return cursor;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only provider");
    }
}
