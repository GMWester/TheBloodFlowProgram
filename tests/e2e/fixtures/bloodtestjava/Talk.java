import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.lang.management.ManagementFactory;

/** Test program of BloodTestJava: says who it is, answers lines, starts a child, ends. GPL-2.0-only. */
public class Talk {
    public static void main(String[] args) throws Exception {
        System.out.println("hello from Java " + System.getProperty("java.version") + " in " + new java.io.File("").getAbsoluteFile().getName() + " with " + String.join(",", args));
        System.out.println("me " + ManagementFactory.getRuntimeMXBean().getName().split("@")[0]);
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, "UTF-8"));
        for (String l; (l = in.readLine()) != null;) {
            if (l.startsWith("exit ")) System.exit(Integer.parseInt(l.substring(5)));
            if (l.equals("child")) {
                boolean windows = System.getProperty("os.name").startsWith("Windows");
                new ProcessBuilder(windows ? new String[] { "ping", "-n", "300", "127.0.0.1" } : new String[] { "sleep", "300" }).start();
                System.out.println("child started");
                continue;
            }
            System.out.println("you said " + l);
        }
    }
}
