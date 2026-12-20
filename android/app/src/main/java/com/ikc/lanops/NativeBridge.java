package com.ikc.lanops;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.Reader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * WebView JS 桥：
 * - requestAsync / startStream / cancelStream：原生执行 HTTP(S)，绕过 WebView CORS 与自签证书限制；
 * - seal / unseal：Android Keystore AES-GCM 加解密本地凭证；
 * - storageGet / storageSet / storageRemove：应用私有目录持久化。
 */
public class NativeBridge {
    private static final String KEY_ALIAS = "lan_ops_master_v1";
    private static final String STORE_DIR = "lanops-store";
    private static final int MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

    private final MainActivity activity;
    private final WebView webView;
    private final File storeDir;
    private final Object storeLock = new Object();
    private final ThreadPoolExecutor requests =
            new ThreadPoolExecutor(
                    6, 6, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(64));
    private volatile boolean closed;
    private final Map<String, HttpURLConnection> activeStreams =
            Collections.synchronizedMap(new HashMap<>());
    private final Set<String> cancelledStreams =
            Collections.synchronizedSet(new HashSet<>());

    public NativeBridge(MainActivity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
        this.storeDir = new File(activity.getFilesDir(), STORE_DIR);
    }

    /* ---------- 本机存储 ---------- */

    private File fileFor(String key) {
        String safe = String.valueOf(key).replaceAll("[^A-Za-z0-9_.-]", "_");
        return new File(storeDir, safe + ".dat");
    }

    @JavascriptInterface
    public String storageGet(String key) {
        synchronized (storeLock) {
            File file = fileFor(key);
            if (!file.exists()) return null;
            try (FileInputStream input = new FileInputStream(file)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int read;
                while ((read = input.read(buffer)) >= 0) out.write(buffer, 0, read);
                return out.toString(StandardCharsets.UTF_8.name());
            } catch (Exception error) {
                return null;
            }
        }
    }

    @JavascriptInterface
    public void storageSet(String key, String value) {
        synchronized (storeLock) {
            try {
                if (!storeDir.exists() && !storeDir.mkdirs()) {
                    throw new IllegalStateException("无法创建本机存储目录");
                }
                File target = fileFor(key);
                File temp = new File(storeDir, target.getName() + ".tmp");
                try (FileOutputStream output = new FileOutputStream(temp)) {
                    output.write(String.valueOf(value).getBytes(StandardCharsets.UTF_8));
                    output.getFD().sync();
                }
                if (target.exists() && !target.delete()) {
                    // 覆盖失败时仍尝试 rename
                }
                if (!temp.renameTo(target)) {
                    throw new IllegalStateException("写入本机存储失败");
                }
            } catch (Exception error) {
                throw new IllegalStateException("写入本机存储失败：" + error.getMessage());
            }
        }
    }

    @JavascriptInterface
    public void storageRemove(String key) {
        synchronized (storeLock) {
            File file = fileFor(key);
            if (file.exists()) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
        }
    }

    /* ---------- Android Keystore 加解密 ---------- */

    private SecretKey masterKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            KeyStore.Entry entry = keyStore.getEntry(KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator generator =
                KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(
                new KeyGenParameterSpec.Builder(
                                KEY_ALIAS,
                                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .build());
        return generator.generateKey();
    }

    @JavascriptInterface
    public String seal(String plain) {
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, masterKey());
            byte[] iv = cipher.getIV();
            byte[] ciphertext = cipher.doFinal(String.valueOf(plain).getBytes(StandardCharsets.UTF_8));
            return "ak1:"
                    + Base64.encodeToString(iv, Base64.NO_WRAP)
                    + ":"
                    + Base64.encodeToString(ciphertext, Base64.NO_WRAP);
        } catch (Exception error) {
            throw new IllegalStateException("加密失败：" + error.getMessage());
        }
    }

    @JavascriptInterface
    public String unseal(String encrypted) {
        try {
            String[] parts = String.valueOf(encrypted).split(":");
            if (parts.length != 3 || !"ak1".equals(parts[0])) {
                throw new IllegalArgumentException("凭证密文格式不正确");
            }
            byte[] iv = Base64.decode(parts[1], Base64.DEFAULT);
            byte[] ciphertext = Base64.decode(parts[2], Base64.DEFAULT);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, masterKey(), new GCMParameterSpec(128, iv));
            return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
        } catch (Exception error) {
            throw new IllegalStateException("凭证解密失败：" + error.getMessage());
        }
    }

    /* ---------- HTTP ---------- */

    private static SSLContext trustAllContext() throws Exception {
        TrustManager[] trustAll =
                new TrustManager[] {
                    new X509TrustManager() {
                        @Override
                        public void checkClientTrusted(X509Certificate[] chain, String authType) {}

                        @Override
                        public void checkServerTrusted(X509Certificate[] chain, String authType) {}

                        @Override
                        public X509Certificate[] getAcceptedIssuers() {
                            return new X509Certificate[0];
                        }
                    }
                };
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, trustAll, new SecureRandom());
        return context;
    }

    private HttpURLConnection openConnection(
            String urlText,
            String method,
            String headersJson,
            String body,
            boolean tlsVerify,
            int timeoutMs)
            throws Exception {
        URL url = new URL(urlText);
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        if (connection instanceof HttpsURLConnection && !tlsVerify) {
            HttpsURLConnection https = (HttpsURLConnection) connection;
            https.setSSLSocketFactory(trustAllContext().getSocketFactory());
            HostnameVerifier verifier = (hostname, session) -> true;
            https.setHostnameVerifier(verifier);
        }
        connection.setRequestMethod(method == null || method.isEmpty() ? "GET" : method);
        connection.setInstanceFollowRedirects(false);
        int timeout = Math.max(1000, timeoutMs);
        connection.setConnectTimeout(timeout);
        connection.setReadTimeout(timeout);
        connection.setUseCaches(false);
        if (headersJson != null && !headersJson.trim().isEmpty()) {
            JSONObject headers = new JSONObject(headersJson);
            Iterator<String> keys = headers.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                Object value = headers.opt(key);
                if (value != null && !JSONObject.NULL.equals(value)) {
                    connection.setRequestProperty(key, String.valueOf(value));
                }
            }
        }
        if (body != null) {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(bytes);
            }
        }
        return connection;
    }

    private static String readAll(InputStream input) throws Exception {
        if (input == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        int total = 0;
        while ((read = input.read(buffer)) >= 0) {
            total += read;
            if (total > MAX_RESPONSE_BYTES) {
                throw new IllegalStateException("响应超过 32MB 上限");
            }
            out.write(buffer, 0, read);
        }
        return out.toString(StandardCharsets.UTF_8.name());
    }

    private String request(
            String url,
            String method,
            String headersJson,
            String body,
            boolean tlsVerify,
            int timeoutMs) {
        JSONObject result = new JSONObject();
        HttpURLConnection connection = null;
        try {
            connection =
                    openConnection(url, method, headersJson, body, tlsVerify, timeoutMs);
            int status = connection.getResponseCode();
            InputStream stream =
                    status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            String responseBody = readAll(stream);
            JSONObject headers = new JSONObject();
            Map<String, java.util.List<String>> fields = connection.getHeaderFields();
            if (fields != null) {
                int count = 0;
                for (Map.Entry<String, java.util.List<String>> entry : fields.entrySet()) {
                    if (entry.getKey() == null || entry.getValue() == null) continue;
                    headers.put(entry.getKey().toLowerCase(), entry.getValue().get(0));
                    if (++count >= 64) break;
                }
            }
            result.put("status", status);
            result.put("headers", headers);
            result.put("body", responseBody);
        } catch (Exception error) {
            try {
                result.put("error", String.valueOf(error.getMessage()));
            } catch (Exception ignored) {
                // ignore
            }
        } finally {
            if (connection != null) connection.disconnect();
        }
        return result.toString();
    }

    @JavascriptInterface
    public void requestAsync(
            String id,
            String url,
            String method,
            String headersJson,
            String body,
            boolean tlsVerify,
            int timeoutMs) {
        long deadline =
                System.nanoTime()
                        + TimeUnit.MILLISECONDS.toNanos(Math.max(1000L, timeoutMs) * 2 + 5000);
        try {
            requests.execute(
                    () -> {
                        if (closed) return;
                        if (System.nanoTime() >= deadline) {
                            dispatchResponse(id, "{\"error\":\"网络请求排队超时，请稍后重试\"}");
                            return;
                        }
                        dispatchResponse(
                                id, request(url, method, headersJson, body, tlsVerify, timeoutMs));
                    });
        } catch (RejectedExecutionException error) {
            dispatchResponse(id, "{\"error\":\"网络请求队列已满或应用已关闭，请稍后重试\"}");
        }
    }

    private void dispatchResponse(String id, String response) {
        if (closed) return;
        activity.runOnUiThread(
                () -> {
                    if (closed) return;
                    webView.evaluateJavascript(
                            "window.__lanOpsResponse&&window.__lanOpsResponse("
                                    + JSONObject.quote(id)
                                    + ","
                                    + JSONObject.quote(response)
                                    + ")",
                            null);
                });
    }

    public void close() {
        closed = true;
        requests.shutdownNow();
    }

    private void dispatchChunk(String id, String chunk) {
        if (closed) return;
        activity.runOnUiThread(
                () -> {
                    if (closed) return;
                    WebView current = webView;
                    if (current == null) return;
                    current.evaluateJavascript(
                            "window.__lanOpsStreamChunk&&window.__lanOpsStreamChunk("
                                    + JSONObject.quote(id)
                                    + ","
                                    + JSONObject.quote(chunk)
                                    + ")",
                            null);
                });
    }

    private void dispatchEnd(String id, String error) {
        if (closed) return;
        activity.runOnUiThread(
                () -> {
                    if (closed) return;
                    WebView current = webView;
                    if (current == null) return;
                    String errorArg = error == null ? "null" : JSONObject.quote(error);
                    current.evaluateJavascript(
                            "window.__lanOpsStreamEnd&&window.__lanOpsStreamEnd("
                                    + JSONObject.quote(id)
                                    + ","
                                    + errorArg
                                    + ")",
                            null);
                });
    }

    @JavascriptInterface
    public void startStream(
            String id,
            String url,
            String method,
            String headersJson,
            String body,
            boolean tlsVerify,
            int timeoutMs) {
        cancelledStreams.remove(id);
        Thread thread =
                new Thread(
                        () -> {
                            HttpURLConnection connection = null;
                            try {
                                connection =
                                        openConnection(
                                                url,
                                                method,
                                                headersJson,
                                                body,
                                                tlsVerify,
                                                Math.max(15000, timeoutMs));
                                activeStreams.put(id, connection);
                                int status = connection.getResponseCode();
                                InputStream stream =
                                        status >= 400
                                                ? connection.getErrorStream()
                                                : connection.getInputStream();
                                if (status < 200 || status >= 300) {
                                    String errorBody = readAll(stream);
                                    dispatchEnd(
                                            id,
                                            "HTTP "
                                                    + status
                                                    + (errorBody.isEmpty()
                                                            ? ""
                                                            : "："
                                                                    + errorBody.substring(
                                                                            0,
                                                                            Math.min(
                                                                                    300,
                                                                                    errorBody
                                                                                            .length()))));
                                    return;
                                }
                                try (Reader reader =
                                        new InputStreamReader(stream, StandardCharsets.UTF_8)) {
                                    char[] buffer = new char[2048];
                                    int read;
                                    while ((read = reader.read(buffer)) >= 0) {
                                        if (cancelledStreams.contains(id)) break;
                                        if (read > 0) {
                                            dispatchChunk(id, new String(buffer, 0, read));
                                        }
                                    }
                                }
                                dispatchEnd(id, null);
                            } catch (Exception error) {
                                if (!cancelledStreams.contains(id)) {
                                    dispatchEnd(id, String.valueOf(error.getMessage()));
                                } else {
                                    dispatchEnd(id, null);
                                }
                            } finally {
                                activeStreams.remove(id);
                                cancelledStreams.remove(id);
                                if (connection != null) connection.disconnect();
                            }
                        },
                        "lanops-stream-" + id);
        thread.setDaemon(true);
        thread.start();
    }

    @JavascriptInterface
    public void cancelStream(String id) {
        cancelledStreams.add(id);
        HttpURLConnection connection = activeStreams.remove(id);
        if (connection != null) {
            try {
                connection.disconnect();
            } catch (Exception ignored) {
                // ignore
            }
        }
    }
}
