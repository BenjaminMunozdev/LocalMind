package com.localmind

import android.graphics.pdf.PdfRenderer
import android.graphics.pdf.PdfRendererPreV
import android.net.Uri
import android.os.Build
import android.os.ext.SdkExtensions
import android.util.Log
import android.util.Xml
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.xmlpull.v1.XmlPullParser
import java.io.ByteArrayInputStream
import java.util.zip.ZipInputStream

/**
 * El texto de un .docx o un .xlsx adjunto, en markdown, para pasárselo al
 * modelo. Los dos son zips con XML: alcanza con java.util.zip y el
 * XmlPullParser de Android, sin bibliotecas.
 *
 * - .docx: los párrafos de word/document.xml; los títulos como `#` y las
 *   tablas como tablas markdown. El texto borrado con control de cambios
 *   (w:delText) no se lee: queda el texto final.
 * - .xlsx: cada hoja como una tabla markdown, con su nombre de título y un
 *   tope de filas.
 * - .pdf: el texto de cada página, con el lector de PDF de Android (API 35,
 *   o la versión para Android 12-14 con la extensión S 13). Sin biblioteca:
 *   el APK no crece, y un Android más viejo no lee PDF. Un PDF escaneado no
 *   trae texto (haría falta OCR).
 *
 * Corre en un hilo aparte: un documento grande tarda en leerse.
 */
class DocumentsModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = NAME

    @ReactMethod
    fun extractText(uri: String, kind: String, maxChars: Double, promise: Promise) {
        Thread {
            try {
                val max = maxChars.toInt()
                val text = when (kind) {
                    "pdf" -> pdfText(uri, max)
                    "docx" -> docxText(readZip(uri, kind)["word/document.xml"] ?: throw IllegalArgumentException("no es un documento de Word"))
                    "xlsx" -> xlsxText(readZip(uri, kind))
                    else -> throw IllegalArgumentException("tipo no soportado: $kind")
                }.trim()
                val result = Arguments.createMap()
                result.putString("text", if (text.length > max) text.substring(0, max) else text)
                result.putBoolean("truncated", text.length > max)
                promise.resolve(result)
            } catch (e: Exception) {
                Log.w(TAG, "no se pudo leer $kind: ${e.message}")
                promise.reject("E_DOCUMENT", e.message ?: "no se pudo leer el archivo", e)
            }
        }.start()
    }

    /** Página a página; deja de leer cuando ya pasó el tope. */
    private fun pdfText(uri: String, max: Int): String {
        val fd = reactApplicationContext.contentResolver.openFileDescriptor(Uri.parse(uri), "r")
            ?: throw IllegalArgumentException("no se pudo abrir el archivo")
        val pages = StringBuilder()
        val add = { i: Int, texts: List<String> ->
            val page = texts.joinToString("\n").trim()
            if (page.isNotEmpty()) {
                pages.append("[página ${i + 1}]\n").append(page).append("\n\n")
            }
        }
        try {
            // El renderer se queda con el descriptor y lo cierra al cerrarse.
            if (Build.VERSION.SDK_INT >= 35) {
                PdfRenderer(fd).use { r ->
                    for (i in 0 until r.pageCount) {
                        if (pages.length > max) break
                        r.openPage(i).use { p -> add(i, p.textContents.map { it.text }) }
                    }
                }
            } else if (Build.VERSION.SDK_INT >= 31 && SdkExtensions.getExtensionVersion(Build.VERSION_CODES.S) >= 13) {
                // shortcut: sin probar en un teléfono con Android 12-14; el de pruebas tiene Android 16.
                PdfRendererPreV(fd).use { r ->
                    for (i in 0 until r.pageCount) {
                        if (pages.length > max) break
                        r.openPage(i).use { p -> add(i, p.textContents.map { it.text }) }
                    }
                }
            } else {
                fd.close()
                throw IllegalArgumentException("esta versión de Android no lee PDF")
            }
        } catch (e: SecurityException) {
            throw IllegalArgumentException("el PDF tiene contraseña")
        }
        Log.i(TAG, "pdf leído · ${pages.length} car.")
        return pages.toString()
    }

    /** Solo las partes que hacen falta, por nombre: el resto del zip se salta. */
    private fun readZip(uri: String, kind: String): Map<String, ByteArray> {
        val wanted: (String) -> Boolean = when (kind) {
            "docx" -> { name -> name == "word/document.xml" }
            else -> { name ->
                name == "xl/sharedStrings.xml" || name == "xl/workbook.xml" ||
                    (name.startsWith("xl/worksheets/sheet") && name.endsWith(".xml"))
            }
        }
        val input = reactApplicationContext.contentResolver.openInputStream(Uri.parse(uri))
            ?: throw IllegalArgumentException("no se pudo abrir el archivo")
        val out = mutableMapOf<String, ByteArray>()
        ZipInputStream(input).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                if (wanted(entry.name)) {
                    out[entry.name] = zip.readBytes()
                }
            }
        }
        if (out.isEmpty()) {
            throw IllegalArgumentException("el archivo está dañado o no es un $kind")
        }
        return out
    }

    private fun parser(bytes: ByteArray): XmlPullParser =
        Xml.newPullParser().apply {
            setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false)
            setInput(ByteArrayInputStream(bytes), "UTF-8")
        }

    private fun docxText(xml: ByteArray): String {
        val p = parser(xml)
        val out = StringBuilder()
        val para = StringBuilder()
        var heading = 0
        // Tablas: filas de celdas; una tabla dentro de otra se aplana en su celda.
        var tableDepth = 0
        val rows = mutableListOf<MutableList<String>>()
        var cell: StringBuilder? = null

        fun endTable() {
            if (rows.isEmpty()) return
            val width = rows.maxOf { it.size }
            rows.forEachIndexed { i, row ->
                val cells = (0 until width).map { c -> row.getOrElse(c) { "" }.replace("|", "\\|") }
                out.append("| ").append(cells.joinToString(" | ")).append(" |\n")
                if (i == 0) out.append("|").append(" --- |".repeat(width)).append('\n')
            }
            out.append('\n')
            rows.clear()
        }

        while (p.next() != XmlPullParser.END_DOCUMENT) {
            when (p.eventType) {
                XmlPullParser.START_TAG -> when (p.name) {
                    "w:tbl" -> tableDepth++
                    "w:tr" -> if (tableDepth == 1) rows.add(mutableListOf())
                    "w:tc" -> if (tableDepth == 1) cell = StringBuilder()
                    "w:pStyle" -> {
                        val v = p.getAttributeValue(null, "w:val") ?: ""
                        heading = HEADING.find(v)?.groupValues?.get(1)?.toIntOrNull()?.coerceIn(1, 6)
                            ?: if (v.equals("Title", true) || v.equals("Ttulo", true)) 1 else 0
                    }
                    "w:t" -> para.append(p.nextText())
                    "w:tab" -> para.append('\t')
                    "w:br", "w:cr" -> para.append(if (cell != null) ' ' else '\n')
                }
                XmlPullParser.END_TAG -> when (p.name) {
                    "w:p" -> {
                        val text = para.toString().trim()
                        para.setLength(0)
                        val c = cell
                        if (c != null) {
                            if (text.isNotEmpty()) {
                                if (c.isNotEmpty()) c.append(' ')
                                c.append(text)
                            }
                        } else if (text.isNotEmpty()) {
                            if (heading > 0) out.append("#".repeat(heading)).append(' ')
                            out.append(text).append("\n\n")
                        }
                        heading = 0
                    }
                    "w:tc" -> if (tableDepth == 1) {
                        rows.lastOrNull()?.add(cell?.toString() ?: "")
                        cell = null
                    }
                    "w:tbl" -> {
                        tableDepth--
                        if (tableDepth == 0) endTable()
                    }
                }
            }
        }
        return out.toString()
    }

    private fun xlsxText(entries: Map<String, ByteArray>): String {
        val shared = entries["xl/sharedStrings.xml"]?.let(::sharedStrings) ?: emptyList()
        val names = entries["xl/workbook.xml"]?.let(::sheetNames) ?: emptyList()
        val sheets = entries.keys
            .mapNotNull { name -> SHEET.find(name)?.groupValues?.get(1)?.toIntOrNull()?.let { it to name } }
            .sortedBy { it.first }
        val out = StringBuilder()
        sheets.forEachIndexed { i, (number, name) ->
            val rows = sheetRows(entries.getValue(name), shared)
            if (rows.isEmpty()) return@forEachIndexed
            out.append("## ").append(names.getOrElse(i) { "hoja $number" }).append("\n\n")
            val width = rows.maxOf { it.size }
            rows.take(MAX_ROWS).forEachIndexed { r, row ->
                val cells = (0 until width).map { c -> row.getOrElse(c) { "" }.replace("|", "\\|").replace('\n', ' ') }
                out.append("| ").append(cells.joinToString(" | ")).append(" |\n")
                if (r == 0) out.append("|").append(" --- |".repeat(width)).append('\n')
            }
            if (rows.size > MAX_ROWS) out.append("\n(… ${rows.size - MAX_ROWS} filas más sin leer)\n")
            out.append('\n')
        }
        if (out.isEmpty()) throw IllegalArgumentException("la planilla no trae datos")
        return out.toString()
    }

    private fun sharedStrings(xml: ByteArray): List<String> {
        val p = parser(xml)
        val list = mutableListOf<String>()
        val item = StringBuilder()
        // El texto fonético (rPh) repite la lectura en japonés: no es contenido.
        var phonetic = false
        while (p.next() != XmlPullParser.END_DOCUMENT) {
            when (p.eventType) {
                XmlPullParser.START_TAG -> when (p.name) {
                    "rPh" -> phonetic = true
                    "t" -> if (!phonetic) item.append(p.nextText())
                }
                XmlPullParser.END_TAG -> when (p.name) {
                    "rPh" -> phonetic = false
                    "si" -> {
                        list.add(item.toString())
                        item.setLength(0)
                    }
                }
            }
        }
        return list
    }

    private fun sheetNames(xml: ByteArray): List<String> {
        val p = parser(xml)
        val names = mutableListOf<String>()
        while (p.next() != XmlPullParser.END_DOCUMENT) {
            if (p.eventType == XmlPullParser.START_TAG && p.name == "sheet") {
                names.add(p.getAttributeValue(null, "name") ?: "hoja ${names.size + 1}")
            }
        }
        return names
    }

    /** Las filas de una hoja; una celda sin referencia va a la siguiente columna. */
    private fun sheetRows(xml: ByteArray, shared: List<String>): List<List<String>> {
        val p = parser(xml)
        val rows = mutableListOf<MutableList<String>>()
        var row: MutableList<String>? = null
        var col = 0
        var type = ""
        val value = StringBuilder()
        while (p.next() != XmlPullParser.END_DOCUMENT) {
            when (p.eventType) {
                XmlPullParser.START_TAG -> when (p.name) {
                    "row" -> {
                        row = mutableListOf()
                        col = 0
                    }
                    "c" -> {
                        type = p.getAttributeValue(null, "t") ?: ""
                        col = p.getAttributeValue(null, "r")?.let(::columnIndex) ?: col
                        value.setLength(0)
                    }
                    "v", "t" -> value.append(p.nextText())
                }
                XmlPullParser.END_TAG -> when (p.name) {
                    "c" -> {
                        val raw = value.toString()
                        val text = when (type) {
                            "s" -> raw.toIntOrNull()?.let { shared.getOrNull(it) } ?: ""
                            "b" -> if (raw == "1") "VERDADERO" else "FALSO"
                            else -> raw
                        }
                        val r = row
                        if (r != null && text.isNotEmpty() && col < MAX_COLUMNS) {
                            while (r.size < col) r.add("")
                            r.add(text)
                        }
                        col++
                    }
                    "row" -> {
                        row?.takeIf { it.isNotEmpty() }?.let(rows::add)
                        row = null
                    }
                }
            }
        }
        return rows
    }

    /** «B7» → 1. */
    private fun columnIndex(ref: String): Int? {
        var n = 0
        for (ch in ref) {
            if (ch !in 'A'..'Z') break
            n = n * 26 + (ch - 'A' + 1)
        }
        return if (n == 0) null else n - 1
    }

    companion object {
        const val NAME = "LocalMindDocuments"
        private const val TAG = "LocalMindDocuments"
        /** Ninguna ventana local lee más que esto de una hoja. */
        private const val MAX_ROWS = 500
        private const val MAX_COLUMNS = 50
        private val HEADING = Regex("(?i)(?:heading|t[íi]?tulo)\\s*(\\d)")
        private val SHEET = Regex("^xl/worksheets/sheet(\\d+)\\.xml$")
    }
}
