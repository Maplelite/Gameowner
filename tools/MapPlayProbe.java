import java.awt.Point;
import java.util.Collection;

import server.life.Monster;
import server.maps.FootholdTree;
import server.maps.MapFactory;
import server.maps.MapObject;
import server.maps.MapleMap;

/**
 * Loads a map the way a player entering it does, spawns what the map lists and
 * checks that the spawns and the spawn portal sit on the map's footholds.
 *
 *   cd cosmic
 *   javac -nowarn -proc:none -cp target/Cosmic.jar -d ../tools ../tools/MapPlayProbe.java
 *   java -Dwz-path=./wz -cp target/Cosmic.jar:../tools MapPlayProbe 100020300
 */
public final class MapPlayProbe {

    public static void main(String[] args) {
        tools.DatabaseConnection.initializeConnectionPool();
        for (String arg : args) {
            int mapid = Integer.parseInt(arg);
            MapleMap map = MapFactory.loadMapFromWz(mapid, 0, 1, null);
            FootholdTree tree = map.getFootholds();
            System.out.printf("map %d: foothold x %d..%d y %d..%d%n",
                    mapid, tree.getX1(), tree.getX2(), tree.getY1(), tree.getY2());

            Point spawn = map.getPortal(0) == null ? null : map.getPortal(0).getPosition();
            if (spawn == null) {
                System.out.println("  no spawn portal (0)");
            } else {
                System.out.printf("  spawn portal 0 at (%d,%d) ground=%s%n",
                        spawn.x, spawn.y, tree.findBelow(spawn) != null);
            }

            map.spawnAllMonstersFromMapSpawnList();
            Collection<MapObject> objects = map.getMapObjects();
            int mobs = 0;
            int grounded = 0;
            for (MapObject object : objects) {
                if (!(object instanceof Monster)) {
                    continue;
                }
                Monster mob = (Monster) object;
                mobs++;
                Point at = mob.getPosition();
                boolean ground = tree.findBelow(at) != null;
                if (ground) {
                    grounded++;
                }
                if (mobs <= 6) {
                    System.out.printf("  mob %d '%s' lv %d hp %d at (%d,%d) on foothold=%s%n",
                            mob.getId(), mob.getName(), mob.getLevel(), mob.getMaxHp(),
                            at.x, at.y, ground);
                }
            }
            System.out.printf("  %d mobs spawned, %d of them on a foothold%n", mobs, grounded);
        }
    }
}
