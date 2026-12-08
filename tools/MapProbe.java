import provider.Data;
import provider.DataProvider;
import provider.DataProviderFactory;
import provider.DataTool;
import provider.wz.WZFiles;

/**
 * Reads imported content back through the server's own wz reader.
 *
 *   javac -cp cosmic/target/Cosmic.jar -d tools tools/MapProbe.java
 *   java -Dwz-path=cosmic/wz -cp cosmic/target/Cosmic.jar:tools MapProbe 103050911 0100200
 *
 * A map id prints its foothold, portal, life and reactor counts; a mob id
 * prints the stats the server will fight with.
 */
public class MapProbe {
    public static void main(String[] args) {
        DataProvider maps = DataProviderFactory.getDataProvider(WZFiles.MAP);
        DataProvider mobs = DataProviderFactory.getDataProvider(WZFiles.MOB);
        for (String arg : args) {
            int id = Integer.parseInt(arg);
            if (id >= 100000000) {  // map ids are nine digits, mob ids seven
                String name = String.format("Map/Map%d/%09d.img", id / 100000000, id);
                Data map = maps.getData(name);
                if (map == null) {
                    System.out.println(id + ": MISSING " + name);
                    continue;
                }
                Data info = map.getChildByPath("info");
                System.out.printf("%d (%s): portals %d, life %d, reactors %d, bgm %s%n",
                        id, name,
                        count(map.getChildByPath("portal")),
                        count(map.getChildByPath("life")),
                        count(map.getChildByPath("reactor")),
                        DataTool.getString(info == null ? null : info.getChildByPath("bgm"), "-"));
            } else {
                String name = String.format("%07d.img", id);
                Data mob = mobs.getData(name);
                if (mob == null) {
                    System.out.println(id + ": MISSING " + name);
                    continue;
                }
                Data info = mob.getChildByPath("info");
                System.out.printf("mob %s: lv %d, hp %d, exp %d, pad %d, mad %d, acc %d, eva %d, boss %d%n",
                        name,
                        DataTool.getInt(info.getChildByPath("level"), 0),
                        DataTool.getInt(info.getChildByPath("maxHP"), 0),
                        DataTool.getInt(info.getChildByPath("exp"), 0),
                        DataTool.getInt(info.getChildByPath("PADamage"), 0),
                        DataTool.getInt(info.getChildByPath("MADamage"), 0),
                        DataTool.getInt(info.getChildByPath("acc"), 0),
                        DataTool.getInt(info.getChildByPath("eva"), 0),
                        DataTool.getInt(info.getChildByPath("boss"), 0));
            }
        }
    }

    private static int count(Data node) {
        return node == null ? 0 : node.getChildren().size();
    }
}
