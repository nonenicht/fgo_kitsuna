import 'package:chaldea/app/app.dart';
import 'package:chaldea/models/models.dart';
import 'package:chaldea/utils/utils.dart';
// Kitsuna 删除：import 'package:chaldea/widgets/widgets.dart';

// Kitsuna 删除：import '../../app/modules/command_code/cmd_code.dart';
// Kitsuna 删除：import '../../app/modules/craft_essence/craft.dart';
// Kitsuna 删除：import '../../app/modules/servant/servant.dart';

mixin GameCardMixin implements RouteInfo {
  int get id;

  int get collectionNo;

  int getCollectionNo(Region region) {
    assert(this is BasicServant || this is BasicCraftEssence || this is CommandCode, runtimeType);
    return ConstData.svtIdToCollectionRemapByRegion[id]?[region] ?? collectionNo;
  }

  int get shownId => collectionNo > 0 ? collectionNo : id;

  String get name;

  int get rarity;

  String? get icon;

  String? get borderedIcon => bordered(icon);

  String? bordered(String? icon) => makeBordered(icon);

  static String? makeBordered(String? icon) {
    if (icon == null) return icon;
    if (icon.contains('bordered')) return icon;
    return icon.replaceAll('.png', '_bordered.png');
  }

  static String? unBordered(String? icon) {
    const suffix = '_bordered.png';
    if (icon != null && icon.endsWith(suffix)) {
      return '${icon.substring(0, icon.length - suffix.length)}.png';
    }
    return icon;
  }

  Transl<String, String> get lName;

  // Kitsuna 删除：GameCardMixin.routeTo（界面代码）

  // Kitsuna 删除：GameCardMixin.iconBuilder（界面代码）

  // Kitsuna 删除：GameCardMixin.cardIconBuilder（界面代码）

  // Kitsuna 删除：GameCardMixin.resolveDetailPage（界面代码）

  // Kitsuna 删除：GameCardMixin.anyCardItemBuilder（界面代码）

  static Transl<String, String> anyCardItemName(int id) {
    return anyCardItem(
      id: id,
      onItem: (obj) => obj.lName,
      onSvt: (obj) => obj.lName,
      onCE: (obj) => obj.lName,
      onCC: (obj) => obj.lName,
      onBasicSvt: (obj) => obj.lName,
      onCostume: (svt, costume) => costume.lName,
      onDefault: () => Transl({}, 'No.$id', 'No.$id'),
    );
  }

  // Kitsuna 删除：GameCardMixin.getRoute（界面代码）

  static T anyCardItem<T>({
    required int id,
    required T? Function(Item item)? onItem,
    required T? Function(Servant svt)? onSvt,
    required T? Function(CraftEssence ce)? onCE,
    required T? Function(CommandCode svt)? onCC,
    required T? Function(BasicServant basicSvt)? onBasicSvt,
    required T? Function(Servant svt, NiceCostume costume)? onCostume,
    required T Function() onDefault,
  }) {
    T? result;
    final gamedata = db.gameData;
    if (gamedata.items.containsKey(id)) {
      result = onItem?.call(gamedata.items[id]!);
    } else if (gamedata.servantsById.containsKey(id)) {
      result = onSvt?.call(gamedata.servantsById[id]!);
    } else if (gamedata.craftEssencesById.containsKey(id)) {
      result = onCE?.call(gamedata.craftEssencesById[id]!);
    } else if (gamedata.commandCodesById.containsKey(id)) {
      result = onCC?.call(gamedata.commandCodesById[id]!);
    } else if (gamedata.entities.containsKey(id)) {
      result = onBasicSvt?.call(gamedata.entities[id]!);
    } else {
      int svtId = id ~/ 100, costumeId = id % 100;
      final svt = gamedata.servantsById[svtId];
      final costume = svt?.costume.values.firstWhereOrNull((e) => e.id == costumeId);
      if (svt != null && costume != null) {
        result = onCostume?.call(svt, costume);
      }
    }
    return result ?? onDefault();
  }
}
