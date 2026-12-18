import android.content.IntentFilter;
import android.net.Uri;
import android.os.PatternMatcher;
import org.w3c.dom.*;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.File;
import java.util.*;

/**
 * Builds BloodFlow's MainActivity intent filters from the generated AndroidManifest.xml with
 * Android's own IntentFilter class (from the Android framework jar) and asks it, the way the
 * package manager does for startActivity/queryIntentActivities (MATCH_DEFAULT_ONLY), whether
 * BloodFlow is offered for intents that file managers really send.
 *
 * Run with scripts/check-android-filters.sh, or: java -cp android-all.jar:. FilterCheck AndroidManifest.xml [--no-suffix]
 *   --no-suffix drops pathSuffix (Android 11 and older do not know it).
 */
public class FilterCheck {
    static final String NS = "http://schemas.android.com/apk/res/android";

    static String a(Element e, String n) {
        String v = e.getAttributeNS(NS, n);
        return v == null || v.isEmpty() ? null : v;
    }

    // aapt2 reads manifest strings with resource escaping: "\\" becomes "\"
    static String unescape(String s) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\' && i + 1 < s.length()) { b.append(s.charAt(++i)); } else b.append(c);
        }
        return b.toString();
    }

    public static void main(String[] args) throws Exception {
        boolean noSuffix = Arrays.asList(args).contains("--no-suffix");
        DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
        f.setNamespaceAware(true);
        Document d = f.newDocumentBuilder().parse(new File(args[0]));
        Element activity = null;
        NodeList acts = d.getElementsByTagName("activity");
        for (int i = 0; i < acts.getLength(); i++) {
            Element e = (Element) acts.item(i);
            if (".MainActivity".equals(a(e, "name"))) activity = e;
        }
        List<IntentFilter> filters = new ArrayList<>();
        NodeList kids = activity.getChildNodes();
        for (int i = 0; i < kids.getLength(); i++) {
            if (!(kids.item(i) instanceof Element) || !"intent-filter".equals(((Element) kids.item(i)).getTagName())) continue;
            Element fe = (Element) kids.item(i);
            IntentFilter flt = new IntentFilter();
            NodeList parts = fe.getChildNodes();
            for (int j = 0; j < parts.getLength(); j++) {
                if (!(parts.item(j) instanceof Element)) continue;
                Element p = (Element) parts.item(j);
                switch (p.getTagName()) {
                    case "action": flt.addAction(a(p, "name")); break;
                    case "category": flt.addCategory(a(p, "name")); break;
                    case "data": {
                        if (a(p, "scheme") != null) flt.addDataScheme(a(p, "scheme"));
                        if (a(p, "host") != null) flt.addDataAuthority(a(p, "host"), a(p, "port"));
                        if (a(p, "path") != null) flt.addDataPath(unescape(a(p, "path")), PatternMatcher.PATTERN_LITERAL);
                        if (a(p, "pathPrefix") != null) flt.addDataPath(unescape(a(p, "pathPrefix")), PatternMatcher.PATTERN_PREFIX);
                        if (a(p, "pathPattern") != null) flt.addDataPath(unescape(a(p, "pathPattern")), PatternMatcher.PATTERN_SIMPLE_GLOB);
                        if (a(p, "pathSuffix") != null && !noSuffix) flt.addDataPath(unescape(a(p, "pathSuffix")), PatternMatcher.PATTERN_SUFFIX);
                        if (a(p, "mimeType") != null) flt.addDataType(a(p, "mimeType"));
                        break;
                    }
                }
            }
            filters.add(flt);
        }
        System.out.println(filters.size() + " intent filters on MainActivity" + (noSuffix ? " (pathSuffix dropped: Android 11 and older)" : ""));

        String V = "android.intent.action.VIEW", S = "android.intent.action.SEND";
        String bgsi = "Photo%202026-12-08%2008.01.bgsi";
        Object[][] cases = {
            // action, uri, type, expected offered
            {V, "content://0@media/external/file/1234", "", true, "Samsung My Files, unknown type (empty type)"},
            {V, "content://0@media/external/file/1234", null, true, "Samsung My Files, no type at all"},
            {V, "content://0@media/external/file/1234", "application/octet-stream", true, "Samsung My Files, octet-stream"},
            {V, "content://media/external_primary/file/77", "", true, "MediaStore primary volume"},
            {V, "content://media/7f2a-1b3c/file/77", "", true, "MediaStore SD-card volume"},
            {V, "content://media/external/downloads/1234", "", true, "MediaStore Downloads"},
            {V, "content://com.sec.android.app.myfiles.FileProvider/device_storage/Download/" + bgsi, "", true, "My Files FileProvider, empty type"},
            {V, "content://com.sec.android.app.myfiles.FileProvider/device_storage/Download/" + bgsi, null, true, "My Files FileProvider, no type"},
            {V, "content://com.sec.android.app.myfiles.FileProvider/device_storage/Download/" + bgsi, "application/octet-stream", true, "My Files FileProvider, octet-stream"},
            {V, "file:///storage/emulated/0/Download/" + bgsi, null, true, "file: URI, no type (old file managers)"},
            {V, "file:///storage/emulated/0/Android/media/com.whatsapp/WhatsApp/Media/WhatsApp%20Documents/" + bgsi, null, true, "file: URI, dotted folders, no type"},
            {V, "file:///storage/emulated/0/Pictures/cat.v2.final.jxl", "", true, "file: URI .jxl, empty type"},
            {V, "file:///storage/emulated/0/Movies/Screen%202026-12-18%2020.21.03.bmmf", null, true, "file: URI .bmmf (a recording), no type"},
            {V, "content://com.sec.android.app.myfiles.FileProvider/device_storage/Download/song.v2.bmmf", "application/octet-stream", true, "My Files .bmmf, octet-stream"},
            {V, "content://com.other.provider/docs/clip.bmmf", "application/x-bmmf", true, ".bmmf with its own type from another provider"},
            {V, "content://com.android.externalstorage.documents/document/primary%3ADownload%2F" + bgsi, "application/octet-stream", true, "DocumentsProvider"},
            {V, "content://com.google.android.apps.nbu.files.provider/1/file%3A%2F%2F%2Fstorage%2Femulated%2F0%2FDownload%2Fcat.jxl", "application/octet-stream", true, "Files by Google"},
            {V, "content://com.mixplorer.provider/x/storage/emulated/0/a.b.c.d.e/cat.JXL".toLowerCase(), "", true, "MiXplorer, five dots before"},
            {V, "content://media/external/images/media/55", "image/jxl", true, "image with a known type"},
            {S, "content://some.provider/x/y", "image/jxl", true, "share an image"},
            {S, "content://some.provider/x/y", "application/octet-stream", true, "share an unknown file"},
            {V, "content://0@media/external/file/99", "application/pdf", true, "My Files PDF (BloodFlow listed too; it hands the file on)"},
            {V, "content://com.other.provider/docs/report.pdf", "application/pdf", false, "PDF from another provider"},
            {V, "https://example.com/" + bgsi, null, false, "web link"},
            {V, "content://com.other.provider/docs/report.pdf", null, false, "untyped PDF from another provider"},
        };
        int bad = 0;
        for (Object[] c : cases) {
            String action = (String) c[0];
            Uri data = Uri.parse((String) c[1]);
            String type = (String) c[2];
            boolean want = (Boolean) c[3];
            boolean got = false;
            int which = -1;
            for (int k = 0; k < filters.size(); k++) {
                IntentFilter flt = filters.get(k);
                if (!flt.hasCategory("android.intent.category.DEFAULT")) continue; // MATCH_DEFAULT_ONLY
                int m = flt.match(action, type, data.getScheme(), data, null, "FilterCheck");
                if (m >= 0) { got = true; which = k; break; }
            }
            if (got != want) bad++;
            System.out.printf("%s %-62s %s%n", got == want ? "ok  " : "FAIL", c[4], got ? "offered (filter " + which + ")" : "not offered");
        }
        System.out.println(bad == 0 ? "ALL PASS" : bad + " FAILED");
        System.exit(bad == 0 ? 0 : 1);
    }
}
