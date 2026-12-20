package cn.dailyvoice.practice;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;

/** Standalone JDK checks. No emulator, filesystem or personal recordings required. */
public final class SavedArchiveTest {
    private static void require(boolean ok) {
        if (!ok) throw new AssertionError("Unexpected verification result");
    }
    public static void main(String[] args) throws IOException {
        byte[] expected = new byte[65539];
        for (int i = 0; i < expected.length; i++) expected[i] = (byte)(i % 251);
        require(SavedArchive.matches(new ByteArrayInputStream(expected), expected));
        require(!SavedArchive.matches(null, expected));
        require(!SavedArchive.matches(new ByteArrayInputStream(new byte[0]), expected));
        require(!SavedArchive.matches(new ByteArrayInputStream(expected, 0, expected.length - 1), expected));
        byte[] corrupt = expected.clone();
        corrupt[32768] ^= 1;
        require(!SavedArchive.matches(new ByteArrayInputStream(corrupt), expected));
        require(!SavedArchive.matches(new ByteArrayInputStream(Arrays.copyOf(expected, expected.length + 1)), expected));
        require(SavedArchive.matches(new ByteArrayInputStream(expected) {
            @Override public int read(byte[] dest, int start, int count) {
                return super.read(dest, start, Math.min(19, count));
            }
        }, expected));
        require(!SavedArchive.matches(new ByteArrayInputStream(expected) {
            @Override public int read(byte[] dest, int start, int count) { return 0; }
        }, expected));
        try {
            SavedArchive.matches(new InputStream() {
                @Override public int read() throws IOException { throw new IOException("test read error"); }
            }, expected);
            throw new AssertionError("Read failure was ignored");
        } catch (IOException expectedFailure) {
            require("test read error".equals(expectedFailure.getMessage()));
        }
        System.out.println("PASS 9 archive read-back checks");
    }
}
