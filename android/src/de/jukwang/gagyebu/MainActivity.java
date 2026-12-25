package de.jukwang.gagyebu;

import android.Manifest;
import android.app.Activity;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.speech.RecognizerIntent;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.net.*;
import java.security.KeyStore;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.*;

/** A thin shell: the page does the work, this class gives it files, the network, the bank sign-in window and speech. */
public class MainActivity extends Activity {
  static final String HOST = "appassets.androidplatform.net", START = "https://" + HOST + "/index.html";
  static final int PICK = 1, SAVE = 2, SPEECH = 3, CAM = 4, DRIVE = 5;
  WebView web; final ExecutorService io = Executors.newFixedThreadPool(3), disk = Executors.newSingleThreadExecutor();
  ValueCallback<Uri[]> picker; PermissionRequest camReq; String saveId, speechId, driveId; byte[] saveData; boolean loaded;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    web = new WebView(this); setContentView(web); getWindow().getDecorView().setSystemUiVisibility(0x2000 | 0x10); /* dark icons on the light status and navigation bars */
    WebSettings s = web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setTextZoom(100); s.setSupportMultipleWindows(false);
    web.addJavascriptInterface(new Bridge(), "GBAndroid");
    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
        Uri u = r.getUrl(); if (!HOST.equals(u.getHost())) return null;
        String p = u.getPath() == null ? "" : u.getPath().replaceFirst("^/", "");
        try { if (p.contains("..")) throw new IOException(); String m = p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "text/javascript" : p.endsWith(".png") ? "image/png" : p.endsWith(".woff2") ? "font/woff2" : "application/octet-stream"; return new WebResourceResponse(m, "utf-8", getAssets().open("www/" + p)); }
        catch (IOException e) { return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<String, String>(), new ByteArrayInputStream(new byte[0])); }
      }
      public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { Uri u = r.getUrl(); if (HOST.equals(u.getHost())) return false; if (r.isForMainFrame()) view(u); return true; }
      @Override public void onPageFinished(WebView v, String u) { loaded = true; }
      public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (picker != null) picker.onReceiveValue(null); picker = cb;
        Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"); i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
        try { startActivityForResult(i, PICK); } catch (ActivityNotFoundException e) { picker = null; return false; } return true;
      }
      @Override public void onPermissionRequest(final PermissionRequest r) { runOnUiThread(new Runnable() { public void run() {
        if (!HOST.equals(r.getOrigin().getHost()) || !Arrays.asList(r.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) { r.deny(); return; }
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE}); else { camReq = r; requestPermissions(new String[]{Manifest.permission.CAMERA}, CAM); } } }); }
    });
    web.loadUrl(START);
  }
  @Override protected void onResume() { super.onResume(); web.onResume(); if (loaded) web.evaluateJavascript("window.GBX&&GBX.resume()", null); }
  @Override protected void onPause() { super.onPause(); }
  @Override public void onBackPressed() { web.evaluateJavascript("!!(window.GBX&&GBX.back())", new ValueCallback<String>() { public void onReceiveValue(String v) { if (!"true".equals(v)) moveTaskToBack(true); } }); }
  @Override public void onRequestPermissionsResult(int c, String[] p, int[] g) { if (c == CAM && camReq != null) { if (g.length > 0 && g[0] == PackageManager.PERMISSION_GRANTED) camReq.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE}); else camReq.deny(); camReq = null; } }
  @Override protected void onActivityResult(int c, int rc, Intent d) {
    if (c == PICK && picker != null) { List<Uri> l = new ArrayList<Uri>(); if (rc == RESULT_OK && d != null) { if (d.getClipData() != null) for (int i = 0; i < d.getClipData().getItemCount(); i++) l.add(d.getClipData().getItemAt(i).getUri()); else if (d.getData() != null) l.add(d.getData()); } picker.onReceiveValue(l.isEmpty() ? null : l.toArray(new Uri[0])); picker = null; }
    else if (c == SAVE && saveId != null) { String id = saveId; saveId = null; if (rc != RESULT_OK || d == null || d.getData() == null) { ok(id, false); return; } try { OutputStream o = getContentResolver().openOutputStream(d.getData()); o.write(saveData); o.close(); ok(id, true); } catch (Exception e) { fail(id, e); } saveData = null; }
    else if (c == DRIVE && driveId != null) { String id = driveId; driveId = null; try { JSONArray out = new JSONArray(); List<Uri> l = new ArrayList<Uri>(); if (rc == RESULT_OK && d != null) { if (d.getClipData() != null) for (int i = 0; i < d.getClipData().getItemCount(); i++) l.add(d.getClipData().getItemAt(i).getUri()); else if (d.getData() != null) l.add(d.getData()); }
        for (Uri u : l) { getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); String n = ""; android.database.Cursor q = getContentResolver().query(u, new String[]{android.provider.OpenableColumns.DISPLAY_NAME}, null, null, null); if (q != null) { if (q.moveToFirst()) n = q.getString(0); q.close(); } out.put(new JSONObject().put("uri", u.toString()).put("name", n)); } ok(id, out.toString()); } catch (Exception e) { fail(id, e); } }
    else if (c == SPEECH && speechId != null) { String id = speechId; speechId = null; ArrayList<String> r = rc == RESULT_OK && d != null ? d.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS) : null; ok(id, r == null || r.isEmpty() ? "" : r.get(0)); }
  }
  void view(Uri u) { try { startActivity(new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception e) { Toast.makeText(this, "열 수 있는 앱이 없습니다.", Toast.LENGTH_SHORT).show(); } }

  /* ---- answers to the page ---- */
  void ok(String id, Object v) { send(id, true, v, null); }
  void fail(String id, Exception e) { send(id, false, e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage(), e instanceof Coded ? "cancelled" : null); }
  void send(final String id, final boolean good, final Object v, final String code) {
    final String js = "GBCB(" + JSONObject.quote(id) + "," + good + "," + (v == null ? "null" : v instanceof String ? JSONObject.quote((String) v) : String.valueOf(v)).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029") + "," + (code == null ? "null" : JSONObject.quote(code)) + ")";
    runOnUiThread(new Runnable() { public void run() { web.evaluateJavascript(js, null); } });
  }
  static class Coded extends Exception { Coded(String m) { super(m); } }

  /* ---- files ---- */
  File dir(String n) { File f = new File(getFilesDir(), n); f.mkdirs(); return f; }
  static String read(File f) throws IOException { return new String(all(new FileInputStream(f)), "UTF-8"); }
  static byte[] all(InputStream i) throws IOException { try { ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[65536]; int n; while ((n = i.read(b)) > 0) o.write(b, 0, n); return o.toByteArray(); } finally { i.close(); } }
  static void write(File f, byte[] d) throws IOException { File t = new File(f.getPath() + ".tmp"); FileOutputStream o = new FileOutputStream(t); try { o.write(d); o.getFD().sync(); } finally { o.close(); } if (!t.renameTo(f)) throw new IOException("저장하지 못했습니다."); }

  /* ---- keys, encrypted with a key that never leaves the phone's keystore ---- */
  SecretKey key() throws Exception { KeyStore k = KeyStore.getInstance("AndroidKeyStore"); k.load(null); if (!k.containsAlias("gb")) { KeyGenerator g = KeyGenerator.getInstance("AES", "AndroidKeyStore"); g.init(new KeyGenParameterSpec.Builder("gb", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT).setBlockModes("GCM").setEncryptionPaddings("NoPadding").build()); g.generateKey(); } return (SecretKey) k.getKey("gb", null); }

  /* ---- network ---- */
  String http(JSONObject o, boolean lan) throws Exception {
    URL u = new URL(o.getString("url")); String h = u.getHost();
    if (!lan && !("https".equals(u.getProtocol()) && (h.equals("api.enablebanking.com") || h.equals("generativelanguage.googleapis.com")))) throw new IOException("blocked host");
    HttpURLConnection c = (HttpURLConnection) (lan ? u.openConnection(Proxy.NO_PROXY) : u.openConnection()); c.setInstanceFollowRedirects(false); c.setConnectTimeout(lan ? 4000 : 20000); c.setReadTimeout(120000); c.setRequestMethod(o.getString("method"));
    JSONObject hd = o.optJSONObject("headers"); if (hd != null) for (Iterator<String> it = hd.keys(); it.hasNext(); ) { String k = it.next(); c.setRequestProperty(k, hd.getString(k)); }
    if (!o.isNull("body")) { c.setDoOutput(true); OutputStream w = c.getOutputStream(); w.write(o.getString("body").getBytes("UTF-8")); w.close(); }
    int st = c.getResponseCode(); InputStream i = st >= 400 ? c.getErrorStream() : c.getInputStream(); String b = i == null ? "" : new String(all(i), "UTF-8"); c.disconnect();
    return new JSONObject().put("status", st).put("body", b).toString();
  }
  /** only files the person picked in the system file dialog */
  Uri picked(String s) throws IOException { for (android.content.UriPermission p : getContentResolver().getPersistedUriPermissions()) if (p.getUri().toString().equals(s)) return p.getUri(); throw new IOException("드라이브 파일을 다시 골라 주세요."); }
  String discover() throws Exception {
    DatagramSocket s = new DatagramSocket(); try { s.setBroadcast(true); s.setSoTimeout(1500); byte[] q = "GAGYEBU?".getBytes("UTF-8"); Set<InetAddress> to = new LinkedHashSet<InetAddress>(); to.add(InetAddress.getByName("255.255.255.255"));
      for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) if (n.isUp() && !n.isLoopback()) for (InterfaceAddress a : n.getInterfaceAddresses()) if (a.getBroadcast() != null) to.add(a.getBroadcast());
      for (InetAddress a : to) try { s.send(new DatagramPacket(q, q.length, a, 47826)); } catch (IOException e) { }
      DatagramPacket p = new DatagramPacket(new byte[64], 64); s.receive(p); String r = new String(p.getData(), 0, p.getLength(), "UTF-8"); if (!r.startsWith("GAGYEBU!")) throw new IOException("no"); return p.getAddress().getHostAddress() + ":" + Integer.parseInt(r.substring(8)); } finally { s.close(); }
  }

  /* ---- updates from GitHub Releases; Android itself refuses a file signed with another key ---- */
  static final String REPO = "jybs7411/gagyebu", INSTALLED = "de.jukwang.gagyebu.INSTALL";
  HttpURLConnection get(String url) throws IOException {
    for (int i = 0; i < 6; i++) { URL u = new URL(url); String h = u.getHost(); if (!"https".equals(u.getProtocol()) || !(h.equals("api.github.com") || h.equals("github.com") || h.endsWith(".githubusercontent.com"))) throw new IOException("blocked host");
      HttpURLConnection c = (HttpURLConnection) u.openConnection(); c.setInstanceFollowRedirects(false); c.setConnectTimeout(15000); c.setReadTimeout(60000); c.setRequestProperty("User-Agent", "Gagyebu"); int st = c.getResponseCode();
      if (st / 100 == 3) { String l = c.getHeaderField("Location"); c.disconnect(); if (l == null) throw new IOException("redirect"); url = new URL(u, l).toString(); continue; } if (st != 200) { c.disconnect(); throw new IOException(st == 404 ? "아직 올라온 버전이 없습니다." : "GitHub 응답 " + st); } return c; }
    throw new IOException("redirect");
  }
  JSONObject latest() throws Exception { JSONObject r = new JSONObject(new String(all(get("https://api.github.com/repos/" + REPO + "/releases/latest").getInputStream()), "UTF-8")), o = new JSONObject().put("version", r.getString("tag_name").replaceFirst("^v", "")); JSONArray a = r.getJSONArray("assets"); for (int i = 0; i < a.length(); i++) { JSONObject x = a.getJSONObject(i); if (x.getString("name").endsWith(".apk")) o.put("url", x.getString("browser_download_url")).put("digest", x.isNull("digest") ? "" : x.optString("digest")).put("size", x.optLong("size")); } return o; }
  Object install() throws Exception {
    JSONObject v = latest(); if (!v.optString("url").startsWith("https://github.com/" + REPO + "/")) throw new IOException("이 버전에는 휴대폰 앱이 없습니다."); byte[] b = all(get(v.getString("url")).getInputStream());
    StringBuilder hex = new StringBuilder("sha256:"); for (byte x : java.security.MessageDigest.getInstance("SHA-256").digest(b)) hex.append(String.format("%02x", x)); if (v.getString("digest").length() > 0 && !v.getString("digest").equalsIgnoreCase(hex.toString())) throw new IOException("받은 파일이 손상되었습니다.");
    android.content.pm.PackageInstaller pi = getPackageManager().getPackageInstaller(); android.content.pm.PackageInstaller.SessionParams sp = new android.content.pm.PackageInstaller.SessionParams(android.content.pm.PackageInstaller.SessionParams.MODE_FULL_INSTALL); sp.setAppPackageName(getPackageName());
    int id = pi.createSession(sp); android.content.pm.PackageInstaller.Session s = pi.openSession(id); try { OutputStream o = s.openWrite("app", 0, b.length); o.write(b); s.fsync(o); o.close(); s.commit(android.app.PendingIntent.getActivity(this, id, new Intent(this, MainActivity.class).setAction(INSTALLED), android.app.PendingIntent.FLAG_UPDATE_CURRENT | (android.os.Build.VERSION.SDK_INT >= 31 ? 1 << 25 : 0)).getIntentSender()); } finally { s.close(); } return true;
  }
  @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); if (!INSTALLED.equals(i.getAction())) return; int st = i.getIntExtra(android.content.pm.PackageInstaller.EXTRA_STATUS, 1);
    if (st == android.content.pm.PackageInstaller.STATUS_PENDING_USER_ACTION) { Intent c = i.getParcelableExtra(Intent.EXTRA_INTENT); if (c != null) startActivity(c); } else if (st != android.content.pm.PackageInstaller.STATUS_SUCCESS && st != android.content.pm.PackageInstaller.STATUS_FAILURE_ABORTED) Toast.makeText(this, "업데이트하지 못했습니다: " + i.getStringExtra(android.content.pm.PackageInstaller.EXTRA_STATUS_MESSAGE), Toast.LENGTH_LONG).show(); }

  /* ---- bank sign-in ---- */
  void auth(final String id, final String url, final String redirect) {
    if (!url.startsWith("https://")) { fail(id, new IOException("bad url")); return; }
    final Dialog d = new Dialog(this, android.R.style.Theme_Material_Light_NoActionBar); final boolean[] done = {false};
    LinearLayout box = new LinearLayout(this); box.setOrientation(LinearLayout.VERTICAL); box.setBackgroundColor(Color.WHITE); int px = (int) (getResources().getDisplayMetrics().density * 12);
    LinearLayout top = new LinearLayout(this); top.setGravity(Gravity.CENTER_VERTICAL); top.setPadding(px, px / 2, px / 2, px / 2); final TextView t = new TextView(this); t.setTextColor(Color.DKGRAY); t.setSingleLine(true); top.addView(t, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1)); Button x = new Button(this); x.setText("닫기"); top.addView(x); box.addView(top);
    final WebView w = new WebView(this); box.addView(w, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1)); w.getSettings().setJavaScriptEnabled(true); w.getSettings().setDomStorageEnabled(true); w.getSettings().setAllowFileAccess(false); w.getSettings().setAllowContentAccess(false);
    android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(w, true);
    w.setWebViewClient(new WebViewClient() {
      boolean hit(String u) { if (!(u.equals(redirect) || u.startsWith(redirect + "?") || u.startsWith(redirect + "#"))) return false; if (!done[0]) { done[0] = true; ok(id, u); w.post(new Runnable() { public void run() { d.dismiss(); } }); } return true; }
      public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { String u = r.getUrl().toString(); if (hit(u)) return true; String sc = r.getUrl().getScheme(); if ("https".equals(sc) || "http".equals(sc)) return false;
        try { Intent i = "intent".equals(sc) ? Intent.parseUri(u, Intent.URI_INTENT_SCHEME) : new Intent(Intent.ACTION_VIEW, r.getUrl()); i.addCategory(Intent.CATEGORY_BROWSABLE); i.setComponent(null); i.setSelector(null); startActivity(i); } catch (Exception e) { } return true; }
      @Override public void onPageStarted(WebView v, String u, Bitmap b) { if (hit(u)) { v.stopLoading(); return; } t.setText(Uri.parse(u).getHost()); }
    });
    x.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { d.dismiss(); } });
    d.setOnDismissListener(new android.content.DialogInterface.OnDismissListener() { public void onDismiss(android.content.DialogInterface i) { w.destroy(); android.webkit.CookieManager.getInstance().removeAllCookies(null); if (!done[0]) { done[0] = true; fail(id, new Coded("은행 연결 창을 닫았습니다.")); } } });
    d.setOnKeyListener(new android.content.DialogInterface.OnKeyListener() { public boolean onKey(android.content.DialogInterface i, int k, android.view.KeyEvent e) { if (k == android.view.KeyEvent.KEYCODE_BACK && w.canGoBack()) { if (e.getAction() == android.view.KeyEvent.ACTION_UP) w.goBack(); return true; } return false; } });
    d.setContentView(box); d.show(); Window win = d.getWindow(); win.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT); win.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE); w.loadUrl(url);
  }

  class Bridge {
    @JavascriptInterface public void call(final String id, final String name, final String args) {
      try {
        final JSONArray a = new JSONArray(args);
        if (name.equals("auth")) { runOnUiThread(new Runnable() { public void run() { auth(id, a.optString(0), a.optString(1)); } }); return; }
        if (name.equals("openExternal")) { if (a.getString(0).startsWith("https://")) view(Uri.parse(a.getString(0))); ok(id, true); return; }
        if (name.equals("save")) { saveId = id; saveData = Base64.decode(a.getString(1), Base64.DEFAULT); String n = a.getString(0); startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(n.endsWith(".json") ? "application/json" : "application/octet-stream").putExtra(Intent.EXTRA_TITLE, n), SAVE); return; }
        if (name.equals("drivePick")) { driveId = id; startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), DRIVE); return; }
        if (name.equals("speech")) { speechId = id; startActivityForResult(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM).putExtra(RecognizerIntent.EXTRA_LANGUAGE, a.getString(0)), SPEECH); return; }
        final boolean net = name.equals("http") || name.equals("lan") || name.equals("discover") || name.startsWith("drive") || name.startsWith("upd");
        (net ? io : disk).execute(new Runnable() { public void run() { try { ok(id, work(name, a)); } catch (Exception e) { fail(id, e); } } });
      } catch (Exception e) { if (id.equals(speechId)) speechId = null; if (id.equals(saveId)) saveId = null; if (id.equals(driveId)) driveId = null; fail(id, e); }
    }
    Object work(String n, JSONArray a) throws Exception {
      if (n.equals("docsLoad")) { StringBuilder s = new StringBuilder("{"); File[] l = dir("docs").listFiles(); if (l != null) for (File f : l) { if (!f.getName().endsWith(".json")) continue; if (s.length() > 1) s.append(','); String p = f.getName(); s.append(JSONObject.quote(p.substring(0, p.length() - 5).replaceFirst("__", "/"))).append(':').append(read(f)); } return s.append('}').toString(); }
      if (n.equals("docPut")) { String p = a.getString(0); if (!p.matches("(months|meta|receipts|offers)/[\\w.-]+") || p.contains("..")) throw new IOException("bad path"); File f = new File(dir("docs"), p.replace("/", "__") + ".json"); if (a.isNull(1)) f.delete(); else write(f, a.getString(1).getBytes("UTF-8")); return true; }
      if (n.equals("updCheck")) return latest().toString();
      if (n.equals("updInstall")) return install();
      if (n.equals("driveGet")) return Base64.encodeToString(all(getContentResolver().openInputStream(picked(a.getString(0)))), Base64.NO_WRAP);
      if (n.equals("drivePut")) { Uri u = picked(a.getString(0)); byte[] b = Base64.decode(a.getString(1), Base64.DEFAULT); OutputStream o; try { o = getContentResolver().openOutputStream(u, "rwt"); } catch (Exception e) { o = getContentResolver().openOutputStream(u, "wt"); } try { o.write(b); o.flush(); } finally { o.close(); } return true; }
      if (n.equals("blobGet")) { File f = new File(dir("blobs"), a.getString(0).replaceAll("\\W", "")); return f.exists() ? read(f) : ""; }
      if (n.equals("blobPut")) { write(new File(dir("blobs"), a.getString(0).replaceAll("\\W", "")), a.getString(1).getBytes("UTF-8")); return true; }
      File sec = new File(getFilesDir(), "secrets.bin");
      if (n.equals("secretsLoad")) { if (!sec.exists()) return ""; byte[] b = all(new FileInputStream(sec)); Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, b, 0, 12)); return new String(c.doFinal(b, 12, b.length - 12), "UTF-8"); }
      if (n.equals("secretsPut")) { Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, key()); byte[] e = c.doFinal(a.getString(0).getBytes("UTF-8")), iv = c.getIV(), o = new byte[12 + e.length]; System.arraycopy(iv, 0, o, 0, 12); System.arraycopy(e, 0, o, 12, e.length); write(sec, o); return true; }
      if (n.equals("http")) return http(a.getJSONObject(0), false);
      if (n.equals("lan")) { String h = a.getString(0); if (!h.matches("[\\w.-]+:\\d{2,5}")) throw new IOException("bad host"); JSONObject r = new JSONObject(http(new JSONObject().put("method", "POST").put("url", "http://" + h + "/sync").put("body", a.getString(1)), true)); if (r.getInt("status") != 200) throw new IOException("PC가 거절했습니다."); return r.getString("body"); }
      if (n.equals("discover")) return MainActivity.this.discover();
      throw new IOException("unknown " + n);
    }
  }
}
