package cn.dailyvoice.practice;

import java.io.IOException;
import java.io.InputStream;

/** Compare a freshly saved archive without holding a second archive in memory. */
final class SavedArchive {
    private SavedArchive() { }

    static boolean matches(InputStream input, byte[] expected) throws IOException {
        if (input == null || expected.length == 0) return false;
        byte[] buffer = new byte[32768];
        int offset = 0;
        while (offset < expected.length) {
            int count = input.read(buffer, 0, Math.min(buffer.length, expected.length - offset));
            if (count <= 0) return false;
            for (int i = 0; i < count; i++) {
                if (buffer[i] != expected[offset + i]) return false;
            }
            offset += count;
        }
        return input.read() == -1;
    }
}
