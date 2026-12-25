package app.sonora.player

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/** Reicht geteilte Bilder (Musikkarten, Jahresrückblick) an andere Apps weiter. */
class ShareProvider : ContentProvider() {
    private fun file(uri: Uri) = File(folder(requireNotNull(context)), File(uri.lastPathSegment.orEmpty()).name)

    override fun onCreate() = true

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r") throw FileNotFoundException("Nur lesen")
        return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun getType(uri: Uri) =
        if (file(uri).extension == "png") "image/png" else "application/octet-stream"

    override fun query(uri: Uri, columns: Array<String>?, where: String?, args: Array<String>?, order: String?) =
        MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply {
            addRow(arrayOf(file(uri).name, file(uri).length()))
        }

    override fun insert(uri: Uri, values: ContentValues?) = null
    override fun update(uri: Uri, values: ContentValues?, where: String?, args: Array<String>?) = 0
    override fun delete(uri: Uri, where: String?, args: Array<String>?) = 0

    companion object {
        private fun folder(context: Context) = File(context.cacheDir, "teilen")

        fun intent(context: Context, name: String, type: String, data: ByteArray): Intent {
            val folder = folder(context)
            folder.deleteRecursively()
            folder.mkdirs()
            val file = File(folder, File(name).name)
            file.writeBytes(data)
            val uri = Uri.parse("content://${context.packageName}.teilen/").buildUpon().appendPath(file.name).build()
            val send = Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            send.clipData = android.content.ClipData.newRawUri(null, uri)
            return Intent.createChooser(send, null)
        }
    }
}
