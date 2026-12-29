#include "Keys.h"

#include "Adjacency.h"
#include "AI.h"
#include "Campaign.h"
#include "Campaign_Types.h"
#include "Debug.h"
#include "Directories.h"
#include "Explosion_Control.h"
#include "Font_Control.h"
#include "Game_Clock.h"
#include "Handle_Doors.h"
#include "Handle_Items.h"
#include "Interface.h"
#include "Isometric_Utils.h"
#include "ItemModel.h"
#include "Items.h"
#include "LoadSaveData.h"
#include "LOS.h"
#include "Map_Screen_Interface.h"
#include "MapScreen.h"
#include "Message.h"
#include "OppList.h"
#include "Overhead.h"
#include "PathAI.h"
#include "Random.h"
#include "RenderWorld.h"
#include "Render_Fun.h"
#include "SkillCheck.h"
#include "Soldier_Control.h"
#include "Soldier_Tile.h"
#include "Soldier_Profile.h"
#include "Sound_Control.h"
#include "StrategicMap.h"
#include "Structure.h"
#include "Tactical_Save.h"
#include "Text.h"
#include "TileDat.h"
#include "Types.h"
#include "WorldDef.h"
#include "WorldMan.h"

#include "ContentManager.h"
#include "GameInstance.h"
#include "Logger.h"

#include <string_theory/string>

#include <vector>
#include <algorithm>

static std::vector<DOOR_STATUS> gpDoorStatus;


#define FOR_EACH_DOOR_STATUS(iter) \
	for (DOOR_STATUS& iter : gpDoorStatus)


KEY KeyTable[NUM_KEYS];

LOCK LockTable[NUM_LOCKS];

/*
LOCK LockTable[NUM_LOCKS] =
{
	// Keys that will open the lock,	Lock type,		Pick diff,	Smash diff
	{{NO_KEY, NO_KEY, NO_KEY, NO_KEY},	LOCK_REGULAR,		0,		0},
	{{0,	NO_KEY, NO_KEY, NO_KEY},	LOCK_REGULAR,		-25,		-25},
	{{1,	NO_KEY, NO_KEY, NO_KEY},	LOCK_REGULAR,		-60,		-55},
	{{2,	NO_KEY, NO_KEY, NO_KEY},	LOCK_REGULAR,		-75,		-80},
	{{3,	NO_KEY, NO_KEY, NO_KEY},	LOCK_REGULAR,		-35,		-45},
	{{4,	NO_KEY, NO_KEY, NO_KEY},	LOCK_REGULAR,		-45,		-60},
	{{5,	NO_KEY, NO_KEY, NO_KEY},	LOCK_REGULAR,		-65,		-90},
	{{6,	NO_KEY, NO_KEY, NO_KEY},	LOCK_PADLOCK,		-60,		-70},
	{{7,	NO_KEY, NO_KEY, NO_KEY},	LOCK_ELECTRONIC,	-50,		-60},
	{{8,	NO_KEY, NO_KEY, NO_KEY},	LOCK_ELECTRONIC,	-75,		-80},
	{{9,	NO_KEY, NO_KEY, NO_KEY},	LOCK_CARD,		-50,		-40},
	{{10,	NO_KEY, NO_KEY, NO_KEY},	LOCK_CARD,		-85,		-80},
	{{11,	NO_KEY, NO_KEY, NO_KEY},	LOCK_REGULAR,		-50,		-50}
};
*/

DOORTRAP const DoorTrapTable[NUM_DOOR_TRAPS] =
{
	{0}, // nothing
	{DOOR_TRAP_STOPS_ACTION}, // explosion
	{DOOR_TRAP_STOPS_ACTION | DOOR_TRAP_RECURRING}, // electric
	{DOOR_TRAP_RECURRING}, // siren
	{DOOR_TRAP_RECURRING | DOOR_TRAP_SILENT}, // silent alarm
	{DOOR_TRAP_RECURRING}, // brothel siren
	{DOOR_TRAP_STOPS_ACTION | DOOR_TRAP_RECURRING}, // super electric
};



//Dynamic array of Doors.  For general game purposes, the doors that are locked and/or trapped
//are permanently saved within the map, and are loaded and allocated when the map is loaded.  Because
//the editor allows more doors to be added, or removed, the actual size of the DoorTable may change.
std::vector<DOOR> DoorTable;


void LoadLockTable(void)
try
{
	UINT32 uiBytesToRead;
	const char *pFileName = BINARYDATADIR "/Locks.bin";

	// Load the Lock Table

	AutoSGPFile hFile(GCM->openGameResForReading(pFileName));

	uiBytesToRead = sizeof( LOCK ) * NUM_LOCKS;
	hFile->read(LockTable, uiBytesToRead);
}
catch (...)
{
	SLOGE("FAILED to LoadLockTable");
	throw;
}


static bool KeyExistsInInventory(SOLDIERTYPE const&, UINT8 key_id);


bool SoldierHasKey(SOLDIERTYPE const& s, UINT8 const key_id)
{
	return KeyExistsInKeyRing(s, key_id) ||
		KeyExistsInInventory(s, key_id);
}


bool KeyExistsInKeyRing(SOLDIERTYPE const& s, UINT8 const key_id)
{
	if (!s.pKeyRing) return false; // No key ring

	KEY_ON_RING const* const end = s.pKeyRing + NUM_KEYS;
	for (KEY_ON_RING const* i = s.pKeyRing; i != end; ++i)
	{
		if (i->ubNumber == 0) continue;
		if (i->ubKeyID != key_id && key_id != ANYKEY) continue;
		return true;
	}
	return false;
}


static bool KeyExistsInInventory(SOLDIERTYPE const& s, UINT8 const key_id)
{
	CFOR_EACH_SOLDIER_INV_SLOT(i, s)
	{
		if (GCM->getItem(i->usItem)->getItemClass() != IC_KEY)    continue;
		if (i->ubKeyID != key_id && key_id != ANYKEY) continue;
		return true;
	}
	return false;
}


static BOOLEAN ValidKey(DOOR* pDoor, UINT8 ubKeyID)
{
	return (pDoor->ubLockID == ubKeyID);
}


static void DoLockDoor(DOOR* pDoor, UINT8 ubKeyID)
{
	// if the door is unlocked and this is the right key, lock the door
	if (!(pDoor->fLocked) && ValidKey( pDoor, ubKeyID ))
	{
		pDoor->fLocked = TRUE;
	}
}


static void DoUnlockDoor(DOOR* pDoor, UINT8 ubKeyID)
{
	// if the door is locked and this is the right key, unlock the door
	if ( (pDoor->fLocked) && ValidKey( pDoor, ubKeyID ))
	{
		// Play lockpicking
		PlayLocationJA2Sample(pDoor->sGridNo, UNLOCK_DOOR_1, MIDVOLUME, 1);

		pDoor->fLocked = FALSE;
	}
}


BOOLEAN AttemptToUnlockDoor(const SOLDIERTYPE* pSoldier, DOOR* pDoor)
{
	const UINT8 ubKeyID = pDoor->ubLockID;
	if (SoldierHasKey(*pSoldier, ubKeyID))
	{
		DoUnlockDoor(pDoor, ubKeyID);
		return TRUE;
	}

	// drat, couldn't find the key
	PlayJA2Sample(KEY_FAILURE, MIDVOLUME, 1, MIDDLEPAN);

	return FALSE;
}


BOOLEAN AttemptToLockDoor(const SOLDIERTYPE* pSoldier, DOOR* pDoor)
{
	const UINT8 ubKeyID = pDoor->ubLockID;
	if (SoldierHasKey(*pSoldier, ubKeyID))
	{
		DoLockDoor(pDoor, ubKeyID);
		return TRUE;
	}

	// drat, couldn't find the key
	return FALSE;
}


BOOLEAN AttemptToCrowbarLock( SOLDIERTYPE * pSoldier, DOOR * pDoor )
{
	INT32 iResult;

	INT8 bSlot = FindUsableObj(pSoldier, CROWBAR);
	if ( bSlot == ITEM_NOT_FOUND )
	{
		// error!
		return( FALSE );
	}

	// generate a noise for thumping on the door
	MakeNoise(pSoldier, pSoldier->sGridNo, pSoldier->bLevel, CROWBAR_DOOR_VOLUME, NOISE_DOOR_SMASHING);

	if ( !pDoor->fLocked )
	{
		// auto success but no XP

		// succeeded! door can never be locked again, so remove from door list...
		RemoveDoorInfoFromTable( pDoor->sGridNo );
		// award experience points?

		// Play lock busted sound
		PlayLocationJA2Sample(pSoldier->sGridNo, BREAK_LOCK, MIDVOLUME, 1);

		return( TRUE );
	}

	if ( pDoor->ubLockID == LOCK_UNOPENABLE )
	{
		// auto failure!
		return( FALSE );
	}

	// possibly damage crowbar
	int bStress = std::min(int(EffectiveStrength(pSoldier)), LockTable[pDoor->ubLockID].ubSmashDifficulty + 30);
	// reduce crowbar status by random % between 0 and 5%
	DamageObj( &(pSoldier->inv[ bSlot ]), (INT8) PreRandom( bStress / 20 ) );

	// did we succeed?

	if ( LockTable[pDoor->ubLockID].ubSmashDifficulty == OPENING_NOT_POSSIBLE )
	{
		// do this to get 'can't do this' messages
		iResult = SkillCheck( pSoldier, OPEN_WITH_CROWBAR, (INT8) ( -100 ) );
		iResult = -100;
	}
	else
	{
		iResult = SkillCheck( pSoldier, OPEN_WITH_CROWBAR, (INT8) ( - (INT8) (LockTable[pDoor->ubLockID].ubSmashDifficulty - pDoor->bLockDamage) ) );
	}

	if (iResult > 0)
	{
		// STR GAIN (20) - Pried open a lock
		StatChange(*pSoldier, STRAMT, 20, FROM_SUCCESS);

		// succeeded! door can never be locked again, so remove from door list...
		RemoveDoorInfoFromTable( pDoor->sGridNo );

		// Play lock busted sound
		PlayLocationJA2Sample(pSoldier->sGridNo, BREAK_LOCK, MIDVOLUME, 1);

		return( TRUE );
	}
	else
	{
		if (iResult > -10)
		{
			// STR GAIN - Damaged a lock by prying
			StatChange(*pSoldier, STRAMT, 5, FROM_SUCCESS);

			// we came close... so do some damage to the lock
			pDoor->bLockDamage += (INT8) (10 + iResult);
		}
		else if ( iResult > -40 && pSoldier->sGridNo != pSoldier->sSkillCheckGridNo )
		{
			// give token point for effort :-)
			StatChange(*pSoldier, STRAMT, 1, FROM_SUCCESS);
		}

		return( FALSE );
	}

}


BOOLEAN AttemptToSmashDoor( SOLDIERTYPE * pSoldier, DOOR * pDoor )
{
	INT32 iResult;
	LOCK  *pLock;

	// generate a noise for thumping on the door
	MakeNoise(pSoldier, pSoldier->sGridNo, pSoldier->bLevel, SMASHING_DOOR_VOLUME, NOISE_DOOR_SMASHING);

	if ( !pDoor->fLocked )
	{
		// auto success but no XP

		// succeeded! door can never be locked again, so remove from door list...
		RemoveDoorInfoFromTable( pDoor->sGridNo );
		// award experience points?

		// Play lock busted sound
		PlayLocationJA2Sample(pSoldier->sGridNo, BREAK_LOCK, MIDVOLUME, 1);

		return( TRUE );
	}

	if ( pDoor->ubLockID == LOCK_UNOPENABLE )
	{
		// auto failure!
		return( FALSE );
	}

	pLock = &(LockTable[pDoor->ubLockID]);

	// did we succeed?
	if ( pLock->ubSmashDifficulty == OPENING_NOT_POSSIBLE )
	{
		// do this to get 'can't do this' messages
		iResult = SkillCheck( pSoldier, SMASH_DOOR_CHECK, (INT8) ( -100 ) );
		iResult = -100;
	}
	else
	{
		iResult = SkillCheck( pSoldier, SMASH_DOOR_CHECK, (INT8) ( - (INT8) (LockTable[pDoor->ubLockID].ubSmashDifficulty - pDoor->bLockDamage) ) );
	}
	if (iResult > 0)
	{
		// STR GAIN (20) - Pried open a lock
		StatChange(*pSoldier, STRAMT, 20, FROM_SUCCESS);

		// succeeded! door can never be locked again, so remove from door list...
		RemoveDoorInfoFromTable( pDoor->sGridNo );
		// award experience points?

		// Play lock busted sound
		PlayLocationJA2Sample(pSoldier->sGridNo, BREAK_LOCK, MIDVOLUME, 1);

		return( TRUE );
	}
	else
	{
		if (iResult > -10)
		{
			// STR GAIN - Damaged a lock by prying
			StatChange(*pSoldier, STRAMT, 5, FROM_SUCCESS);

			// we came close... so do some damage to the lock
			pDoor->bLockDamage += (INT8) (10 + iResult);
		}
		else if ( iResult > -40 && pSoldier->sGridNo != pSoldier->sSkillCheckGridNo )
		{
			// give token point for effort :-)
			StatChange(*pSoldier, STRAMT, 1, FROM_SUCCESS);
		}
		return( FALSE );
	}
}

BOOLEAN AttemptToPickLock( SOLDIERTYPE * pSoldier, DOOR * pDoor )
{
	INT32 iResult;
	INT8  bReason;
	LOCK  *pLock;

	if ( pDoor->ubLockID == LOCK_UNOPENABLE )
	{
		// auto failure!
		return( FALSE );
	}

	pLock = &(LockTable[pDoor->ubLockID]);

	// look up the type of lock to see if it is electronic or not
	if (pLock->ubLockType == LOCK_CARD || pLock->ubLockType == LOCK_ELECTRONIC )
	{
		bReason = ELECTRONIC_LOCKPICKING_CHECK;
	}
	else
	{
		bReason = LOCKPICKING_CHECK;
	}

	// Play lockpicking
	// ATE: Moved to animation
	//PlayLocationJA2Sample(pSoldier->sGridNo, PICKING_LOCK, MIDVOLUME, 1);

	// See if we measure up to the task.
	// The difficulty is negated here to make it a skill adjustment
	if ( pLock->ubPickDifficulty == OPENING_NOT_POSSIBLE )
	{
		// do this to get 'can't do this' messages
		iResult = SkillCheck( pSoldier, bReason, (INT8) ( -100 ) );
		iResult = -100;
	}
	else
	{
		iResult = SkillCheck( pSoldier, bReason, (INT8) ( - (INT8) (pLock->ubPickDifficulty) ) );
	}
	if (iResult > 0)
	{
		// MECHANICAL GAIN:  Picked open a lock
		StatChange(*pSoldier, MECHANAMT, pLock->ubPickDifficulty / 5, FROM_SUCCESS);

		// DEXTERITY GAIN:  Picked open a lock
		StatChange(*pSoldier, DEXTAMT, pLock->ubPickDifficulty / 10, FROM_SUCCESS);

		// succeeded!
		pDoor->fLocked = FALSE;
		return( TRUE );
	}
	else
	{
		// NOTE: failures are not rewarded, since you can keep trying indefinitely...

		// check for traps
		return( FALSE );
	}
}

BOOLEAN AttemptToUntrapDoor( SOLDIERTYPE * pSoldier, DOOR * pDoor )
{
	INT32 iResult;

	// See if we measure up to the task.
	if ( pDoor->ubTrapID == EXPLOSION  )
	{
		iResult = SkillCheck( pSoldier, DISARM_TRAP_CHECK, static_cast<int8_t>(-pDoor->ubTrapLevel * 7) );
	}
	else
	{
		iResult = SkillCheck( pSoldier, DISARM_ELECTRONIC_TRAP_CHECK, static_cast<int8_t>(-pDoor->ubTrapLevel * 7) );
	}

	if (iResult > 0)
	{
		// succeeded!
		pDoor->ubTrapLevel = 0;
		pDoor->ubTrapID = NO_TRAP;
		return( TRUE );
	}
	else
	{
		// trap should REALLY go off now!
		return( FALSE );
	}
}

BOOLEAN ExamineDoorForTraps( SOLDIERTYPE * pSoldier, DOOR * pDoor )
{
	// Check to see if there is a trap or not on this door
	INT8 bDetectLevel;

	if (pDoor->ubTrapID == NO_TRAP)
	{
		// No trap!
		pDoor->bPerceivedTrapped = DOOR_PERCEIVED_UNTRAPPED;
	}
	else
	{
		if (pDoor->bPerceivedTrapped == DOOR_PROVED_TRAPPED)
		{
			return( TRUE );
		}
		else
		{
			bDetectLevel = CalcTrapDetectLevel( pSoldier, TRUE );
			if (bDetectLevel < pDoor->ubTrapLevel)
			{
				pDoor->bPerceivedTrapped = DOOR_PERCEIVED_UNTRAPPED;
			}
			else
			{
				pDoor->bPerceivedTrapped = DOOR_PROVED_TRAPPED;
				return( TRUE );
			}
		}
	}
	return( FALSE );
}

BOOLEAN HasDoorTrapGoneOff( SOLDIERTYPE * pSoldier, DOOR * pDoor )
{
	// Check to see if the soldier causes the trap to go off
	INT8 bDetectLevel;

	if (pDoor->ubTrapID != NO_TRAP)
	{
		// one quick check to see if the guy sees the trap ahead of time!
		bDetectLevel = CalcTrapDetectLevel( pSoldier, FALSE );
		if (bDetectLevel < pDoor->ubTrapLevel)
		{
			// trap goes off!
			return( TRUE );
		}
	}
	return( FALSE );
}


ST::string GetTrapName(DOOR const& d)
{
	UINT8 trap_kind = d.ubTrapID;
	switch (trap_kind)
	{
		case BROTHEL_SIREN:  trap_kind = SIREN;    break;
		case SUPER_ELECTRIC: trap_kind = ELECTRIC; break;
	}
	return pDoorTrapStrings[trap_kind];
}


void HandleDoorTrap(SOLDIERTYPE& s, DOOR const& d)
{
	if (!(DoorTrapTable[d.ubTrapID].fFlags & DOOR_TRAP_SILENT))
	{
		ST::string trap_name = GetTrapName(d);
		ScreenMsg(MSG_FONT_YELLOW, MSG_INTERFACE, st_format_printf(TacticalStr[LOCK_TRAP_HAS_GONE_OFF_STR], trap_name));
	}

	// set trap off
	switch (d.ubTrapID)
	{
		case EXPLOSION:
			// cause damage as a regular hand grenade
			IgniteExplosion(NULL, 25, s.sGridNo, HAND_GRENADE, 0);
			break;

		case SIREN:
			// play siren sound effect but otherwise treat as silent alarm, calling
			// available enemies to this location
			PlayLocationJA2Sample(d.sGridNo, KLAXON_ALARM, MIDVOLUME, 5);
			/* FALLTHROUGH */

		case SILENT_ALARM:
			// Get all available enemies running here
			CallAvailableEnemiesTo(d.sGridNo);
			break;

		case BROTHEL_SIREN:
			PlayLocationJA2Sample(d.sGridNo, KLAXON_ALARM, MIDVOLUME, 5);
			CallAvailableKingpinMenTo(d.sGridNo);
			// no one is authorized any more!
			gMercProfiles[MADAME].bNPCData = 0;
			break;

		case ELECTRIC:
			// insert electrical sound effect here
			PlayLocationJA2Sample(d.sGridNo, DOOR_ELECTRICITY, MIDVOLUME, 1);

			s.attacker = &s;
			s.bBeingAttackedCount++;
			gTacticalStatus.ubAttackBusyCount++;
			SLOGD("Trap gone off. Busy count: {}", gTacticalStatus.ubAttackBusyCount);

			SoldierTakeDamage(&s, 10 + PreRandom(10), 3 + PreRandom(3) * 1000,
						TAKE_DAMAGE_ELECTRICITY, NULL);
			break;

		case SUPER_ELECTRIC:
			// insert electrical sound effect here
			PlayLocationJA2Sample(d.sGridNo, DOOR_ELECTRICITY, MIDVOLUME, 1);

			s.attacker = &s;
			s.bBeingAttackedCount++;
			gTacticalStatus.ubAttackBusyCount++;
			SLOGD("Trap gone off. Busy count: {}", gTacticalStatus.ubAttackBusyCount);

			SoldierTakeDamage(&s, 20 + PreRandom(20), 6 + PreRandom(6) * 1000, TAKE_DAMAGE_ELECTRICITY, NULL);
			break;

		default:
			// no trap
			break;
	}
}


BOOLEAN AttemptToBlowUpLock( SOLDIERTYPE * pSoldier, DOOR * pDoor )
{
	INT32 iResult;
	INT8  bSlot = NO_SLOT;

	bSlot = FindObj( pSoldier, SHAPED_CHARGE );
	if (bSlot == NO_SLOT)
	{
		return( FALSE );
	}

	iResult = SkillCheck( pSoldier, PLANTING_BOMB_CHECK, 0 );
	if (iResult >= -20)
	{
		// Do explosive graphic....
		{
			ANITILE_PARAMS AniParams;
			INT16 sGridNo;
			INT16 sX, sY, sZ;

			// Get gridno
			sGridNo = pDoor->sGridNo;

			// Get sX, sy;
			sX = CenterX( sGridNo );
			sY = CenterY( sGridNo );

			// Get Z position, based on orientation....
			sZ = 20;

			AniParams = ANITILE_PARAMS{};
			AniParams.sGridNo = sGridNo;
			AniParams.ubLevelID = ANI_TOPMOST_LEVEL;
			AniParams.sDelay = (INT16)( 100 );
			AniParams.sStartFrame = 0;
			AniParams.uiFlags = ANITILE_FORWARD | ANITILE_ALWAYS_TRANSLUCENT;
			AniParams.sX = sX;
			AniParams.sY = sY;
			AniParams.sZ = sZ;
			AniParams.zCachedFile = TILECACHEDIR "/miniboom.sti";
			CreateAnimationTile( &AniParams );

			PlayLocationJA2Sample(sGridNo, SMALL_EXPLODE_1, HIGHVOLUME, 1);

			// Remove the explosive.....
			bSlot = FindObj( pSoldier, SHAPED_CHARGE );
			if (bSlot != NO_SLOT)
			{
				RemoveObjs( &(pSoldier->inv[ bSlot ]), 1 );
				DirtyMercPanelInterface( pSoldier, DIRTYLEVEL2 );
			}
		}

		// Not sure if this makes sense, but the explosive is small.
		// Double the damage here as we are damaging a lock rather than a person
		if (pDoor->damageLock(GCM->getExplosive(SHAPED_CHARGE)->getBlastEffect()->damage * 2))
		{
			// Lock destroyed, award experience points?
			return( TRUE );
		}
	}
	else
	{
		bSlot = FindObj( pSoldier, SHAPED_CHARGE );
		if (bSlot != NO_SLOT)
		{
			RemoveObjs( &(pSoldier->inv[ bSlot ]), 1 );
			DirtyMercPanelInterface( pSoldier, DIRTYLEVEL2 );
		}

		// OOPS! ... BOOM!
		IgniteExplosionXY(NULL, pSoldier->sX, pSoldier->sY, gpWorldLevelData[pSoldier->sGridNo].sHeight, pSoldier->sGridNo, SHAPED_CHARGE, 0);
	}
	return( FALSE );
}

bool DOOR::damageLock(int const additionalDamage)
{
	bLockDamage = std::min<int>(INT8_MAX, bLockDamage + additionalDamage);
	if (bLockDamage > LockTable[ubLockID].ubSmashDifficulty)
	{
		// Display message!
		ScreenMsg(FONT_MCOLOR_LTYELLOW, MSG_INTERFACE, TacticalStr[LOCK_HAS_BEEN_DESTROYED]);

		// succeeded! door can never be locked again, so remove from door list...
		RemoveDoorInfoFromTable(sGridNo);
		return true;
	}
	return false;
}

//File I/O for loading the door information from the map.  This automatically allocates
//the exact number of slots when loading.
void LoadDoorTableFromMap(HWFILE const f)
{
	TrashDoorTable();

	UINT8 numDoors = 0;
	f->read(&numDoors, sizeof(numDoors));
	if (numDoors == 0) return;

	DoorTable.assign(numDoors, DOOR{});
	f->read(DoorTable.data(), sizeof(DOOR) * numDoors);

	// OK, reset perceived values to nothing...
	FOR_EACH_DOOR(d)
	{
		d.bPerceivedLocked  = DOOR_PERCEIVED_UNKNOWN;
		d.bPerceivedTrapped = DOOR_PERCEIVED_UNKNOWN;
	}
}


//Saves the existing door information to the map.  Before it actually saves, it'll verify that the
//door still exists.  Otherwise, it'll ignore it.  It is possible in the editor to delete doors in
//many different ways, so I opted to put it in the saving routine.
void SaveDoorTableToMap( HWFILE fp )
{
	size_t i = 0;

	while (i < DoorTable.size())
	{
		if (!OpenableAtGridNo( DoorTable[ i ].sGridNo ))
			RemoveDoorInfoFromTable( DoorTable[ i ].sGridNo );
		else
			i++;
	}
	Assert(DoorTable.size() <= UINT8_MAX);
	UINT8 numDoors = static_cast<UINT8>(DoorTable.size());
	fp->writeArray(numDoors, DoorTable.data());
}


//The editor adds locks to the world.  If the gridno already exists, then the currently existing door
//information is overwritten.
void AddDoorInfoToTable( DOOR *pDoor )
{
	FOR_EACH_DOOR(d)
	{
		if (d.sGridNo != pDoor->sGridNo) continue;
		d = *pDoor;
		return;
	}

	//no existing door found, so add a new one.
	DoorTable.push_back(*pDoor);
}

//When the editor removes a door from the world, this function looks for and removes accompanying door
//information.  If the entry is not the last entry, the last entry is move to it's current slot, to keep
//everything contiguous.
void RemoveDoorInfoFromTable( INT32 iMapIndex )
{
	for (size_t i = 0; i < DoorTable.size(); i++)
	{
		if (DoorTable[ i ].sGridNo == iMapIndex)
		{
			DoorTable.erase(DoorTable.begin() + i);
			return;
		}
	}
}

//This is the link to see if a door exists at a gridno.
DOOR* FindDoorInfoAtGridNo( INT32 iMapIndex )
{
	FOR_EACH_DOOR(d)
	{
		if (d.sGridNo == iMapIndex) return &d;
	}
	return NULL;
}

//Upon world deallocation, the door table needs to be deallocated.
void TrashDoorTable()
{
	DoorTable.clear();
}

void UpdateDoorPerceivedValue( DOOR *pDoor, int action )
{
	if ( pDoor->fLocked ) {
		pDoor->bPerceivedLocked = DOOR_PERCEIVED_LOCKED;
	} else if ( !pDoor->fLocked ) {
		pDoor->bPerceivedLocked = DOOR_PERCEIVED_UNLOCKED;
	}

	if (action == HANDLE_DOOR_UNTRAP) {
		if (pDoor->ubTrapID == NO_TRAP) {
			pDoor->bPerceivedTrapped = DOOR_PROVED_UNTRAPPED;
		} else {
			if (pDoor->ubTrapID == SILENT_ALARM) {
				if (pDoor->bPerceivedTrapped != DOOR_PROVED_TRAPPED) {
					pDoor->bPerceivedTrapped = DOOR_PERCEIVED_UNTRAPPED;
				}
			} else {
				pDoor->bPerceivedTrapped = DOOR_PROVED_TRAPPED;
			}
		}
	} else if (action == HANDLE_DOOR_EXAMINE) {
		pDoor->bPerceivedTrapped = DOOR_PROVED_TRAPPED;
	} else {
		if (pDoor->ubTrapID == SILENT_ALARM || pDoor->ubTrapID == NO_TRAP) {
			if (pDoor->bPerceivedTrapped != DOOR_PROVED_TRAPPED) {
				pDoor->bPerceivedTrapped = DOOR_PERCEIVED_UNTRAPPED;
			}
		} else {
			pDoor->bPerceivedTrapped = DOOR_PROVED_TRAPPED;
		}
	}
}


void SaveDoorTableToDoorTableTempFile(const SGPSector& sector)
{
	AutoSGPFile f(GCM->tempFiles()->openForWriting(GetMapTempFileName(SF_DOOR_TABLE_TEMP_FILES_EXISTS, sector), true));
	Assert(DoorTable.size() <= UINT8_MAX);
	UINT8 numDoors = static_cast<UINT8>(DoorTable.size());
	f->writeArray(numDoors, DoorTable.data());
	// Set the sector flag indicating that there is a Door table temp file present
	SetSectorFlag(sector, SF_DOOR_TABLE_TEMP_FILES_EXISTS);
}


void LoadDoorTableFromDoorTableTempFile()
{
	ST::string const zMapName = GetMapTempFileName( SF_DOOR_TABLE_TEMP_FILES_EXISTS, gWorldSector);

	//If the file doesnt exists, its no problem.
	if (!GCM->tempFiles()->exists(zMapName)) return;

	//Get rid of the existing door table
	TrashDoorTable();

	AutoSGPFile hFile(GCM->tempFiles()->openForReading(zMapName));

	//Read in the number of doors
	UINT8 numDoors = 0;
	hFile->read(&numDoors, sizeof(UINT8));

	//if there is no doors to load
	if (numDoors != 0)
	{
		DoorTable.assign(numDoors, DOOR{});
		hFile->read(DoorTable.data(), sizeof(DOOR) * numDoors);
	}
}


// is_open is True if the door is open, false if it is closed
bool ModifyDoorStatus(GridNo const gridno, BOOLEAN const is_open, BOOLEAN const perceived_open)
{
	// Find the base tile for the door structure and use that gridno
	STRUCTURE* const structure = FindStructure(gridno, STRUCTURE_ANYDOOR);
	if (!structure) return false;

	STRUCTURE* const base = FindBaseStructure(structure);
	if (!base) return false;
	GridNo const base_gridno = base->sGridNo;

	// Check to see if the user is adding an existing door
	FOR_EACH_DOOR_STATUS(d)
	{
		if (d.sGridNo != base_gridno) continue;

		// Set the status
		if (perceived_open != DONTSETDOORSTATUS)
		{
			if (perceived_open)
				d.ubFlags |= DOOR_PERCEIVED_OPEN;
			else
				d.ubFlags &= ~DOOR_PERCEIVED_OPEN;

			// Turn off perceived not set flag
			d.ubFlags &= ~DOOR_PERCEIVED_NOTSET;
		}

		if (is_open != DONTSETDOORSTATUS)
		{
			if (is_open)
				d.ubFlags |= DOOR_OPEN;
			else
				d.ubFlags &= ~DOOR_OPEN;
		}

		return true;
	}

	// Add a new door status structure
	gpDoorStatus.push_back(DOOR_STATUS{});

	DOOR_STATUS& d = gpDoorStatus.back();
	d.sGridNo = base_gridno;

	// Init the flags
	d.ubFlags = 0;

	if (is_open) d.ubFlags |= DOOR_OPEN;

	// if a new door, use same as actual
	if (perceived_open == DONTSETDOORSTATUS)
	{
		d.ubFlags |= DOOR_PERCEIVED_NOTSET;
	}
	else if (is_open)
	{
		d.ubFlags |= DOOR_PERCEIVED_OPEN;
	}

	// Flag the tile as containing a door status
	gpWorldLevelData[base_gridno].ubExtFlags[0] |= MAPELEMENT_EXT_DOOR_STATUS_PRESENT;
	return true;
}


void TrashDoorStatusArray( )
{
	gpDoorStatus.clear();
}


// Returns a doors status value, NULL if not found
DOOR_STATUS* GetDoorStatus(INT16 const sGridNo)
{
	if (gpDoorStatus.empty()) return 0;

	// Find the base tile for the door structure and use that gridno
	STRUCTURE* const structure = FindStructure(sGridNo, STRUCTURE_ANYDOOR);
	if (!structure) return 0;
	STRUCTURE const* const base = FindBaseStructure(structure);
	if (!base) return 0;

	FOR_EACH_DOOR_STATUS(d)
	{
		if (d.sGridNo == base->sGridNo) return &d;
	}

	return 0;
}


static bool IsCloseEnoughAndHasLOS(SOLDIERTYPE const& s, GridNo const gridno, INT16 const dist_visible)
{
	return
		// Is he close enough to see that gridno if he turns his head?
		PythSpacesAway(s.sGridNo, gridno) <= dist_visible &&
		// Can we trace a line of sight to his x,y coordinates? (taking into account
		// we are definitely aware of this guy now)
		SoldierTo3DLocationLineOfSightTest(&s, gridno, 0, 0, dist_visible, TRUE);
}



// Preserve the original door-visibility rule and allow the cooperative
// authority to evaluate it for only the authenticated player's own mercs.
static bool MercSeesDoor(SOLDIERTYPE const& s, STRUCTURE const& doorStruct, GridNo const gridno)
{
	if (s.bLife < OKLIFE || s.sGridNo == NOWHERE || !s.bInSector) return false;

	GridNo adjGridNo;
	AdjacentTileInfo::RelativeDefines wallRelDefs;

	for (const AdjacentTileInfo& tile : adjacentTiles)
	{
		if (!(doorStruct.fFlags & tile.doorType)) continue;

		// skip if the door can't be interacted with with minimal AP cost from this tile
		if (tile.open_AP != HANDLE_DOOR_OPEN && tile.close_AP != HANDLE_DOOR_OPEN) continue;

		wallRelDefs = tile.relativeTo[GetBitPositionIndex(doorStruct.ubWallOrientation)];
		adjGridNo = gridno + wallRelDefs.incRelToBase;
		if (adjGridNo < 0 || adjGridNo >= WORLD_MAX) continue;

		if (wallRelDefs.dirToTest != DIRECTION_IRRELEVANT)
		{	// skip tiles with a wall block between them and this door
			if (gubWorldMovementCosts[adjGridNo][wallRelDefs.dirToTest][0] == TRAVELCOST_WALL) continue;
		}

		if (s.sGridNo == adjGridNo)
		{
			WorldDirections testedDir;
			if (wallRelDefs.dirToTest == DIRECTION_IRRELEVANT)
			{
				testedDir = static_cast<WorldDirections>(OppositeDirection(wallRelDefs.dirToTurnTo));
			}
			else
			{
				testedDir = wallRelDefs.dirToTest;
			}
			if (IS_TRAVELCOST_DOOR(gubWorldMovementCosts[adjGridNo][testedDir][0])) return true;
		}

		INT16 const dist_visible = DistanceVisible(&s, DIRECTION_IRRELEVANT, DIRECTION_IRRELEVANT, adjGridNo, 0);
		if (IsCloseEnoughAndHasLOS(s, adjGridNo, dist_visible))
		{
			// marker of a tile that has the door opening towards it
			if ( !(doorStruct.fFlags & (STRUCTURE_GARAGEDOOR | STRUCTURE_SLIDINGDOOR)) &&
				 tile.open_AP == HANDLE_DOOR_OPEN && tile.close_AP == HANDLE_DOOR_OPEN ) return true;
			INT16 adjTileDist = CardinalSpacesAway(s.sGridNo, adjGridNo);
			INT16 altTileDist;
			if (adjGridNo == gridno)
			{
				GridNo oppToBaseGridNo = NewGridNo(gridno, DirectionInc(wallRelDefs.dirToTurnTo));
				altTileDist = CardinalSpacesAway(s.sGridNo, oppToBaseGridNo);
			}
			else
			{
				altTileDist = CardinalSpacesAway(s.sGridNo, gridno);
			}
			if (adjTileDist < altTileDist) return true;
		}
	}
	return false;
}

bool AllMercsLookForDoor(STRUCTURE const& doorStruct, GridNo const gridno)
{
	if (!GetDoorStatus(gridno)) return false;
	CFOR_EACH_IN_TEAM(i, OUR_TEAM)
	{
		if (MercSeesDoor(*i, doorStruct, gridno)) return true;
	}
	return false;
}

std::vector<std::pair<int,bool>> CoopObservedDoorStates(std::vector<const SOLDIERTYPE*> const& viewers)
{
	std::vector<std::pair<int,bool>> out;
	FOR_EACH_DOOR_STATUS(d)
	{
		if (d.sGridNo < 0 || d.sGridNo >= WORLD_MAX) continue;
		const auto* structure=FindStructure(d.sGridNo, STRUCTURE_ANYDOOR);
		if (!structure) continue; // destruction is a separate presentation feature
		const bool open=bool(structure->fFlags & STRUCTURE_OPEN);
		if (open!=bool(d.ubFlags & DOOR_OPEN)) continue;
		for (const auto* viewer:viewers)
		{
			if (!viewer || viewer->bTeam!=OUR_TEAM || viewer->bLevel!=0 || !viewer->bActive) continue;
			if (MercSeesDoor(*viewer,*structure,d.sGridNo)){out.emplace_back(d.sGridNo,open);break;}
		}
		if(out.size()>=64)break;
	}
	// Static doors do not necessarily have an original runtime DOOR_STATUS
	// until first interacted with. Advertise only intact nearby doors which
	// this owner actually sees. A small bounded neighbourhood suffices for
	// the original adjacent-door UI; do not enumerate hidden map geometry.
	for (const auto* viewer : viewers)
	{
		if (!viewer || viewer->bTeam != OUR_TEAM || viewer->bLevel != 0 ||
		    !viewer->bActive || !viewer->bInSector || viewer->sGridNo < 0 ||
		    viewer->sGridNo >= WORLD_MAX) continue;
		const int x = viewer->sGridNo % WORLD_COLS, y = viewer->sGridNo / WORLD_COLS;
		for (int dy = -2; dy <= 2 && out.size() < 64; ++dy)
		for (int dx = -2; dx <= 2 && out.size() < 64; ++dx)
		{
			if (x + dx < 0 || x + dx >= WORLD_COLS || y + dy < 0 || y + dy >= WORLD_ROWS) continue;
			const GridNo grid = (y + dy) * WORLD_COLS + x + dx;
			auto* door = FindStructure(grid, STRUCTURE_ANYDOOR);
			if (!door) continue;
			auto* base = FindBaseStructure(door);
			if (!base || base->sGridNo != grid || GetDoorStatus(grid)) continue;
			if (std::any_of(out.begin(),out.end(),[&](const auto& d){return d.first == grid;})) continue;
			if (MercSeesDoor(*viewer,*base,grid)) out.emplace_back(grid,bool(base->fFlags & STRUCTURE_OPEN));
		}
	}
	return out;
}


// Inactive co-op container prototype. Only callers with an already admitted
// owner FOV grid may query this; no sector scan, no pool/lock/trap inspection.
// HandleStructChangeFromGridNo uses FindStructure(OPENABLE) on this grid, so
// reject ambiguous cells instead of guessing which object the callback opens.
STRUCTURE* CoopOrdinaryContainerAt(GridNo const grid)
{
    if (grid < 0 || grid >= WORLD_MAX) return nullptr;
    auto* candidate = FindStructure(grid, STRUCTURE_OPENABLE);
    if (!candidate || FindNextStructure(candidate, STRUCTURE_OPENABLE) ||
        FindStructure(grid, STRUCTURE_ANYDOOR)) return nullptr;
    if ((candidate->fFlags & (STRUCTURE_ANYDOOR | STRUCTURE_SWITCH)) ||
        candidate->sCubeOffset != STRUCTURE_ON_GROUND ||
        FindBaseStructure(candidate) != candidate || candidate->sGridNo != grid ||
        !candidate->pDBStructureRef || !candidate->pDBStructureRef->pDBStructure ||
        candidate->pDBStructureRef->pDBStructure->bPartnerDelta == NO_PARTNER_STRUCTURE)
        return nullptr;
    return candidate;
}

std::vector<std::pair<int,bool>> CoopObservedContainerStates(std::vector<int> const& viewerGroundTiles,std::vector<int> const& viewerRooms)
{
    // Input must be the original read-only CoopQueryObservedVisibility result
    // for the authorized owner, never client-supplied or a union across owners.
    // Sort/deduplicate for deterministic bounded projection.
    auto grids = viewerGroundTiles;
    std::sort(grids.begin(), grids.end());
    grids.erase(std::unique(grids.begin(), grids.end()), grids.end());
    std::vector<std::pair<int,bool>> out;
    for (const int grid : grids)
    {
        if (grid < 0 || grid >= WORLD_MAX) continue;
        // The original sprite interaction refuses a visible roof. Shared
        // MAPELEMENT_REVEALED cannot authorize another player's interior.
        // Require this very same viewer's current original room observation,
        // and fail closed for a roof without a valid room. Never widen G.
        if(FindStructure(grid,STRUCTURE_ROOF)){
            const int room=GetRoom(static_cast<GridNo>(grid));
            if(room<=NO_ROOM||room>=MAX_ROOMS||std::find(viewerRooms.begin(),viewerRooms.end(),room)==viewerRooms.end())continue;
        }
        const auto* container = CoopOrdinaryContainerAt(static_cast<GridNo>(grid));
        if (!container) continue;
        out.emplace_back(grid, bool(container->fFlags & STRUCTURE_OPEN));
        if (out.size() == 64) break;
    }
    return out;
}

#if !defined(__EMSCRIPTEN__) && !defined(__ANDROID__)
// Explicit discarded QA only. Choose a real, intact static door using the
// same original per-owner visibility rule; mutate just that door by the
// original callback. No locks, traps, hidden info or campaign continuation.
// Discarded fixture only: use an intact initially untracked ordinary
// unlocked game door, with no trap, and place a QA character at the original
// adjacent interaction tile. The real browser command then does the work.
bool CoopPrepareAdjacentDoorQa(SOLDIERTYPE& actor,std::vector<const SOLDIERTYPE*> const& peer,int& grid,bool& opened)
{
    for(int g=0;g<WORLD_MAX;++g){
        if(g%WORLD_COLS<2||g%WORLD_COLS>=WORLD_COLS-2||g/WORLD_COLS<2||g/WORLD_COLS>=WORLD_ROWS-2||GetDoorStatus(g))continue;
        auto* structure=FindStructure(g,STRUCTURE_ANYDOOR);if(!structure)continue;
        auto* base=FindBaseStructure(structure);if(!base||base->sGridNo!=g||!(base->fFlags&STRUCTURE_DOOR))continue;
        if(!MercSeesDoor(actor,*base,g))continue;
        if(const auto* d=FindDoorInfoAtGridNo(g);d&&(d->fLocked||d->ubTrapID!=NO_TRAP))continue;
        if(std::any_of(peer.begin(),peer.end(),[&](const auto* p){return p&&MercSeesDoor(*p,*base,g);}))continue;
        uint8_t direction=0;const auto old=actor.ubDoorHandleCode;
        const auto adjacent=FindAdjacentGridExAdvanced(&actor,*base,g,&direction);actor.ubDoorHandleCode=old;
        if(adjacent<0||adjacent>=WORLD_MAX)continue;
        if(adjacent!=actor.sGridNo&&!TeleportSoldier(actor,adjacent,false))return false;
        const auto own=CoopObservedDoorStates({&actor}),other=CoopObservedDoorStates(peer);
        opened=bool(base->fFlags&STRUCTURE_OPEN);grid=g;
        return !GetDoorStatus(g)&&std::find(own.begin(),own.end(),std::pair<int,bool>{g,opened})!=own.end()&&
          std::none_of(other.begin(),other.end(),[&](const auto& d){return d.first==g;});
    }
    return false;
}

bool CoopPrepareDoorViewQa(std::vector<const SOLDIERTYPE*> const& a,std::vector<const SOLDIERTYPE*> const& b,int& grid,bool& opened)
{
    auto sees=[](auto const& viewers,STRUCTURE const& s,int g){
        for(const auto* viewer:viewers)if(viewer&&viewer->bInSector&&viewer->bLevel==0&&MercSeesDoor(*viewer,s,g))return true;
        return false;
    };
    for(int g=0;g<WORLD_MAX;++g){
        auto* s=FindStructure(g,STRUCTURE_ANYDOOR);if(!s)continue;
        auto* base=FindBaseStructure(s);if(!base||base->sGridNo!=g)continue;
        if(!sees(a,*base,g)||sees(b,*base,g))continue;
        const bool before=bool(base->fFlags&STRUCTURE_OPEN);
        if(!ModifyDoorStatus(g,before,before))continue;
        HandleDoorChangeFromGridNo(nullptr,g,TRUE);
        auto* now=FindStructure(g,STRUCTURE_ANYDOOR);
        if(!now||bool(now->fFlags&STRUCTURE_OPEN)==before)return false;
        opened=!before;grid=g;
        const auto own=CoopObservedDoorStates(a),peer=CoopObservedDoorStates(b);
        return std::find(own.begin(),own.end(),std::pair<int,bool>{g,opened})!=own.end()&&
          std::none_of(peer.begin(),peer.end(),[&](const auto& d){return d.first==g;});
    }
    return false;
}
#endif

static bool InternalIsPerceivedDifferentThanReality(DOOR_STATUS const&);
static void InternalUpdateDoorGraphicFromStatus(DOOR_STATUS const&, bool dirty);
static void InternalUpdateDoorsPerceivedValue(DOOR_STATUS&);


void MercLooksForDoors(SOLDIERTYPE const& s)
{
	FOR_EACH_DOOR_STATUS(d)
	{
		if (!InternalIsPerceivedDifferentThanReality(d)) continue;

		GridNo const gridno = d.sGridNo;
		STRUCTURE const& doorStruct = *FindStructure(gridno, STRUCTURE_ANYDOOR);
		GridNo adjGridNo;
		AdjacentTileInfo::RelativeDefines wallRelDefs;

		for (const AdjacentTileInfo& tile : adjacentTiles)
		{
			if (!(doorStruct.fFlags & tile.doorType)) continue;

			// skip if the door can't be interacted with with minimal AP cost from this tile
			if (tile.open_AP != HANDLE_DOOR_OPEN && tile.close_AP != HANDLE_DOOR_OPEN) continue;

			wallRelDefs = tile.relativeTo[GetBitPositionIndex(doorStruct.ubWallOrientation)];
			adjGridNo = gridno + wallRelDefs.incRelToBase;

			bool isTileVisible = false;
			if (wallRelDefs.dirToTest != DIRECTION_IRRELEVANT)
			{	// skip tiles with a wall block between them and this door
				if (gubWorldMovementCosts[adjGridNo][wallRelDefs.dirToTest][0] == TRAVELCOST_WALL) continue;
			}

			if (s.sGridNo == adjGridNo)
			{
				WorldDirections testedDir;
				if (wallRelDefs.dirToTest == DIRECTION_IRRELEVANT)
				{
					testedDir = static_cast<WorldDirections>(OppositeDirection(wallRelDefs.dirToTurnTo));
				}
				else
				{
					testedDir = wallRelDefs.dirToTest;
				}
				if (IS_TRAVELCOST_DOOR(gubWorldMovementCosts[adjGridNo][testedDir][0])) isTileVisible = true;
			}

			if (!isTileVisible)
			{
				INT16 const dist_visible = DistanceVisible(&s, DIRECTION_IRRELEVANT, DIRECTION_IRRELEVANT, adjGridNo, 0);
				if (IsCloseEnoughAndHasLOS(s, adjGridNo, dist_visible))
				{
					// marker of a tile that has the door opening towards it
					if ( !(doorStruct.fFlags & (STRUCTURE_GARAGEDOOR | STRUCTURE_SLIDINGDOOR)) &&
						 tile.open_AP == HANDLE_DOOR_OPEN && tile.close_AP == HANDLE_DOOR_OPEN) isTileVisible = true;
					else
					{
						INT16 adjTileDist = CardinalSpacesAway(s.sGridNo, adjGridNo);
						INT16 altTileDist;
						if (adjGridNo == gridno)
						{
							GridNo oppToBaseGridNo = NewGridNo(gridno, DirectionInc(wallRelDefs.dirToTurnTo));
							altTileDist = CardinalSpacesAway(s.sGridNo, oppToBaseGridNo);
						}
						else
						{
							altTileDist = CardinalSpacesAway(s.sGridNo, gridno);
						}
						if (adjTileDist < altTileDist) isTileVisible = true;
					}
				}
			}
			if (isTileVisible)
			{
				InternalUpdateDoorsPerceivedValue(d);
				InternalUpdateDoorGraphicFromStatus(d, true);
				break;
			}
		}
	}
}


static void SynchronizeDoorStatusToStructureData(DOOR_STATUS const& d)
{
	// First look for a door structure here
	STRUCTURE* const s = FindStructure(d.sGridNo, STRUCTURE_ANYDOOR);
	if (!s) return;

	// ATE: One of the purposes of this function is to MAKE sure the door status
	// MATCHES the struct data value - if not - change (REGARDLESS of perceived
	// being used or not)
	bool const door_open   = d.ubFlags & DOOR_OPEN;
	bool const struct_open = s->fFlags & STRUCTURE_OPEN;
	if (door_open == struct_open) return;

	// Swap!
	STRUCTURE *base = FindBaseStructure(s);
	if (!base)
	{
		SLOGW("Door structure data at {} was not found", d.sGridNo);
		return;
	}
	INT16 sBaseGridNo = base->sGridNo;
	SwapStructureForPartner(base);
	RecompileLocalMovementCosts(sBaseGridNo);
}


#if defined(__EMSCRIPTEN__) && defined(SC13_REPLICA_V2_EXPERIMENT)
// Presentation-only exact state. No tactical command, key, trap, sound
// or strategic callback: the authoritative native engine owns those.
int CoopReplicaDoorState(GridNo grid)
{
    const auto* structure=FindStructure(grid,STRUCTURE_ANYDOOR);
    return structure?int(bool(structure->fFlags&STRUCTURE_OPEN)):-1;
}
bool CoopReplicaSetDoorState(GridNo grid,bool open)
{
    if(grid<0||grid>=WORLD_MAX||CoopReplicaDoorState(grid)<0)return false;
    if(!ModifyDoorStatus(grid,open,open))return false;
    const auto* status=GetDoorStatus(grid);if(!status)return false;
    SynchronizeDoorStatusToStructureData(*status);
    InternalUpdateDoorGraphicFromStatus(*status,true);
    return CoopReplicaDoorState(grid)==int(open);
}
// Geometry only: original non-persistent partner swap, not the gameplay
// callback (which would reveal pools, play sounds and run story events).
int CoopReplicaContainerState(GridNo grid)
{
    const auto* container=CoopOrdinaryContainerAt(grid);
    return container?int(bool(container->fFlags&STRUCTURE_OPEN)):-1;
}
bool CoopReplicaSetContainerState(GridNo grid,bool open)
{
    auto* container=CoopOrdinaryContainerAt(grid);
    if(!container)return false;
    if(bool(container->fFlags&STRUCTURE_OPEN)==open)return true;
    if(!SwapStructureForPartner(container))return false;
    RecompileLocalMovementCosts(grid);
    InvalidateWorldRedundency();
    SetRenderFlags(RENDER_FLAG_FULL);
    return CoopReplicaContainerState(grid)==int(open);
}

#endif

void UpdateDoorGraphicsFromStatus()
{
	FOR_EACH_DOOR_STATUS(d)
	{
		// ATE: Make sure door status flag and struct info are synchronized
		SynchronizeDoorStatusToStructureData(d);
		InternalUpdateDoorGraphicFromStatus(d, false);
	}
}


static void InternalUpdateDoorGraphicFromStatus(DOOR_STATUS const& d, bool const dirty)
{
	// OK, look at perceived status and adjust graphic
	// First look for a door structure here...
	STRUCTURE* const s = FindStructure(d.sGridNo, STRUCTURE_ANYDOOR);
	if (!s) return;

	STRUCTURE* const base = FindBaseStructure(s);
	LEVELNODE* const node = FindLevelNodeBasedOnStructure(base);

	// Get status we want to change to
	bool const want_to_be_open = d.ubFlags & DOOR_PERCEIVED_OPEN;

	// First look for an opened door
	// get what it is now
	bool openend_graphic = false;
	INT32 cnt;
	for (cnt = 0; gClosedDoorList[cnt] != -1; ++cnt)
	{
		// IF WE ARE A SHADOW TYPE
		if (node->usIndex == gClosedDoorList[cnt])
		{
			openend_graphic = true;
			break;
		}
	}

	// We either have an opened graphic, in which case we want to switch to the
	// closed, or a closed in which case we want to switch to opened
	// adjust o' graphic

	// We now need to test these things against the true structure data we may
	// need to only adjust the graphic here
	if (want_to_be_open && s->fFlags & STRUCTURE_OPEN)
	{
		// Adjust graphic

		// Loop through and and find opened graphic for the closed one
		for (INT32 i = 0; gOpenDoorList[i] != -1; ++i)
		{
			// IF WE ARE A SHADOW TYPE
			if (node->usIndex == gOpenDoorList[i])
			{
				// OK, now use opened graphic.
				node->usIndex = gClosedDoorList[i];
				goto dirty_end;
			}
		}
		return;
	}

	// If we want to be closed but structure is closed
	if (!want_to_be_open && !(s->fFlags & STRUCTURE_OPEN))
	{
		// Adjust graphic

		// Loop through and and find closed graphic for the opend one
		for (INT32 i = 0; gClosedDoorList[i] != -1; ++i)
		{
			// IF WE ARE A SHADOW TYPE
			if (node->usIndex == gClosedDoorList[i])
			{
				node->usIndex = gOpenDoorList[i];
				goto dirty_end;
			}
		}
		return;
	}

	if (openend_graphic && !want_to_be_open)
	{
		// Close the beast!
		node->usIndex = gOpenDoorList[cnt];
	}
	else if (!openend_graphic && want_to_be_open)
	{
		bool different = false;
		// Find the closed door graphic and adjust
		for (INT32 i = 0; gOpenDoorList[i] != -1; ++i)
		{
			// IF WE ARE A SHADOW TYPE
			if (node->usIndex == gOpenDoorList[i])
			{
				// Open the beast!
				different = true;
				node->usIndex = gClosedDoorList[i];
				break;
			}
		}
		if (!different) return;
	}
	else
	{
		return;
	}

	{ GridNo const base_grid_no = base->sGridNo;
		SwapStructureForPartner(base);
		RecompileLocalMovementCosts(base_grid_no);
	}

dirty_end:
	if (dirty)
	{
		InvalidateWorldRedundency();
		SetRenderFlags(RENDER_FLAG_FULL);
	}
}


static bool InternalIsPerceivedDifferentThanReality(DOOR_STATUS const& d)
{
	return d.ubFlags & DOOR_PERCEIVED_NOTSET ||
		((d.ubFlags & DOOR_OPEN) != 0) != ((d.ubFlags & DOOR_PERCEIVED_OPEN) != 0);
}


static void InternalUpdateDoorsPerceivedValue(DOOR_STATUS& d)
{
	// Set perceived value the same as actual
	d.ubFlags &= ~(DOOR_PERCEIVED_NOTSET | DOOR_PERCEIVED_OPEN);
	d.ubFlags |= (d.ubFlags & DOOR_OPEN ? DOOR_PERCEIVED_OPEN : 0);
}


void SaveDoorStatusArrayToDoorStatusTempFile(const SGPSector& sector)
{
	// Turn off any door busy flags
	FOR_EACH_DOOR_STATUS(d) d.ubFlags &= ~DOOR_BUSY;

	AutoSGPFile f(GCM->tempFiles()->openForWriting(GetMapTempFileName(SF_DOOR_STATUS_TEMP_FILE_EXISTS, sector), true));
	Assert(gpDoorStatus.size() <= UINT8_MAX);
	UINT8 numDoorStatus = static_cast<UINT8>(gpDoorStatus.size());
	f->writeArray(numDoorStatus, gpDoorStatus.data());

	// Set the flag indicating that there is a door status array
	SetSectorFlag(sector, SF_DOOR_STATUS_TEMP_FILE_EXISTS);
}


void LoadDoorStatusArrayFromDoorStatusTempFile()
{
	TrashDoorStatusArray();

	AutoSGPFile f(GCM->tempFiles()->openForReading(GetMapTempFileName(SF_DOOR_STATUS_TEMP_FILE_EXISTS, gWorldSector)));

	// Load the number of elements in the door status array
	UINT8 numDoorStatus = 0;
	f->read(&numDoorStatus, sizeof(UINT8));
	if (numDoorStatus == 0) return;

	gpDoorStatus.assign(numDoorStatus, DOOR_STATUS{});
	f->read(gpDoorStatus.data(), sizeof(DOOR_STATUS) * numDoorStatus);

	// Set flags in map for containing a door status
	FOR_EACH_DOOR_STATUS(d)
	{
		gpWorldLevelData[d.sGridNo].ubExtFlags[0] |= MAPELEMENT_EXT_DOOR_STATUS_PRESENT;
	}

	// The graphics will be updated later in the loading process
	UpdateDoorGraphicsFromStatus();
}


void SaveKeyTableToSaveGameFile(HWFILE const f)
{
	FOR_EACH(KEY const, i, KeyTable)
	{
		KEY const& k = *i;
		BYTE       data[8];
		DataWriter d{data};
		INJ_SKIP(d, 4)
		INJ_U16( d, k.usSectorFound)
		INJ_U16( d, k.usDateFound)
		Assert(d.getConsumed() == lengthof(data));
		f->write(data, sizeof(data));
	}
}


void LoadKeyTableFromSaveedGameFile(HWFILE const f)
{
	FOR_EACH(KEY, i, KeyTable)
	{
		BYTE data[8];
		f->read(data, sizeof(data));
		KEY&  k = *i;
		DataReader d{data};
		EXTR_SKIP(d, 4)
		EXTR_U16( d, k.usSectorFound)
		EXTR_U16( d, k.usDateFound)
		Assert(d.getConsumed() == lengthof(data));
	}
}


void ExamineDoorsOnEnteringSector()
{
	// If this is Omerta, don't do it
	if (GetTownIdForSector(gWorldSector) == OMERTA) return;

	// Check time
	if (GetWorldTotalMin() - gTacticalStatus.uiTimeSinceLastInTactical < 30) return;

	// If there is at least one human being in that sector, close doors.
	CFOR_EACH_NON_PLAYER_SOLDIER(s)
	{
		if (!s->bInSector) continue;

		FOR_EACH_DOOR_STATUS(d)
		{
			// If open, close
			if (!(d.ubFlags & DOOR_OPEN)) continue;
			HandleDoorChangeFromGridNo(0, d.sGridNo, TRUE);
		}
		break;
	}
}


void DropKeysInKeyRing(SOLDIERTYPE& s, GridNo const gridno, INT8 const level, Visibility const visible, bool const add_to_drop_list, INT32 const drop_list_slot, bool const use_unloaded)
{
	KEY_ON_RING* const key_ring = s.pKeyRing;
	if (!key_ring) return; // No key ring

	bool const here = !use_unloaded && s.sSector == gWorldSector;
	for (KEY_ON_RING* i = key_ring; i != key_ring + NUM_KEYS; ++i)
	{
		KEY_ON_RING& k = *i;
		if (k.ubNumber == 0) continue;

		OBJECTTYPE o;
		CreateKeyObject(&o, k.ubNumber, k.ubKeyID);

		// Zero out entry
		k.ubNumber = 0;
		k.ubKeyID  = INVALID_KEY_NUMBER;

		if (add_to_drop_list)
		{
			AddItemToLeaveIndex(&o, drop_list_slot);
		}
		else if (here)
		{
			AddItemToPool(gridno, &o, visible, level, 0, 0);
		}
		else
		{
			AddItemsToUnLoadedSector(s.sSector, gridno, 1, &o, level, WORLD_ITEM_FIND_SWEETSPOT_FROM_GRIDNO | WORLD_ITEM_REACHABLE, 0, visible);
		}
	}
}


#ifdef WITH_UNITTESTS
#include "gtest/gtest.h"

TEST(Keys, asserts)
{
	EXPECT_EQ(sizeof(LOCK), 46u);
	EXPECT_EQ(sizeof(DOOR), 14u);
	EXPECT_EQ(sizeof(DOOR_STATUS), 4u);
}


// Disposable unit-only structure fixture. No map or campaign is loaded:
// install exact original STRUCTURE/DB records in known synthetic cells and
// restore the world pointers on scope exit. The FOV test calls the original
// read-only traversal, not a fabricated list of visible tiles.
#include "FOV.h"
#include "Environment.h"
#include <memory>

namespace {
struct SyntheticCoopContainer {
    const GridNo grid;
    DB_STRUCTURE db{};
    DB_STRUCTURE_REF ref{};
    STRUCTURE structure{};
    STRUCTURE* const savedHead;
    STRUCTURE* const savedTail;
    SyntheticCoopContainer(GridNo at,StructureFlags flags=STRUCTURE_OPENABLE|STRUCTURE_GENERIC|STRUCTURE_BASE_TILE,
        int level=STRUCTURE_ON_GROUND,int partner=1):
        grid(at),savedHead(gpWorldLevelData[at].pStructureHead),savedTail(gpWorldLevelData[at].pStructureTail)
    {
        db.bPartnerDelta=partner;
        ref.pDBStructure=&db;
        structure.pDBStructureRef=&ref;
        structure.fFlags=flags;
        structure.sGridNo=grid;
        structure.sBaseGridNo=grid;
        structure.sCubeOffset=level;
        gpWorldLevelData[grid].pStructureHead=&structure;
        gpWorldLevelData[grid].pStructureTail=&structure;
    }
    ~SyntheticCoopContainer(){
        gpWorldLevelData[grid].pStructureHead=savedHead;
        gpWorldLevelData[grid].pStructureTail=savedTail;
    }
    SyntheticCoopContainer(const SyntheticCoopContainer&)=delete;
    SyntheticCoopContainer& operator=(const SyntheticCoopContainer&)=delete;
};
constexpr GridNo fixtureGrid(int x,int y){return static_cast<GridNo>(y*WORLD_COLS+x);}
struct SyntheticFovScene {
    const SGPSector savedSector=gWorldSector;
    const UINT32 savedTacticalFlags=gTacticalStatus.uiFlags;
    const BOOLEAN savedCaves=gfCaves;
    SyntheticFovScene(){gWorldSector=SGPSector(9,1,0);gTacticalStatus.uiFlags&=~OUR_MERCS_AUTO_MOVE;gfCaves=FALSE;}
    ~SyntheticFovScene(){gWorldSector=savedSector;gTacticalStatus.uiFlags=savedTacticalFlags;gfCaves=savedCaves;}
};
void initializeFixtureViewer(SOLDIERTYPE& s,GridNo grid){
    s.bTeam=OUR_TEAM;
    s.bActive=TRUE;
    s.bInSector=TRUE;
    s.bLevel=0;
    s.bLife=80;
    s.sGridNo=grid;
    s.bDirection=EAST;
}
}

TEST(CoopContainers, OriginalFovIsIndependentAndRevokes)
{
    SyntheticFovScene scene;
    SyntheticCoopContainer first(fixtureGrid(65,65));
    SyntheticCoopContainer second(fixtureGrid(115,115),STRUCTURE_OPENABLE|STRUCTURE_GENERIC|STRUCTURE_BASE_TILE|STRUCTURE_OPEN);
    SOLDIERTYPE ownerOne{},ownerTwo{};
    initializeFixtureViewer(ownerOne,fixtureGrid(64,65));
    initializeFixtureViewer(ownerTwo,fixtureGrid(114,115));
    const auto firstFlags=first.structure.fFlags,secondFlags=second.structure.fFlags;
    const auto firstTile=gpWorldLevelData[first.grid].uiFlags,secondTile=gpWorldLevelData[second.grid].uiFlags;
    const auto observed=[&](SOLDIERTYPE& viewer){
        const auto visible=CoopQueryObservedVisibility(&viewer);
        return CoopObservedContainerStates(visible.groundTiles,visible.rooms);
    };
    const std::vector<std::pair<int,bool>> firstOnly{{first.grid,false}},secondOnly{{second.grid,true}};
    EXPECT_EQ(observed(ownerOne),firstOnly);
    EXPECT_EQ(observed(ownerTwo),secondOnly);
    ownerOne.sGridNo=fixtureGrid(35,35);
    EXPECT_TRUE(observed(ownerOne).empty());
    EXPECT_EQ(observed(ownerTwo),secondOnly);
    ownerTwo.sGridNo=fixtureGrid(64,65);
    EXPECT_EQ(observed(ownerTwo),firstOnly);
    ownerTwo.bBlindedCounter=1;
    EXPECT_TRUE(observed(ownerTwo).empty());
    EXPECT_EQ(first.structure.fFlags,firstFlags);
    EXPECT_EQ(second.structure.fFlags,secondFlags);
    EXPECT_EQ(gpWorldLevelData[first.grid].uiFlags,firstTile);
    EXPECT_EQ(gpWorldLevelData[second.grid].uiFlags,secondTile);
}

TEST(CoopContainers, OnlyUnambiguousOrdinaryGroundBase)
{
    SyntheticCoopContainer ordinary(fixtureGrid(71,72));
    SyntheticCoopContainer door(fixtureGrid(72,72),STRUCTURE_OPENABLE|STRUCTURE_DOOR|STRUCTURE_BASE_TILE);
    SyntheticCoopContainer sw(fixtureGrid(73,72),STRUCTURE_OPENABLE|STRUCTURE_SWITCH|STRUCTURE_BASE_TILE);
    SyntheticCoopContainer roof(fixtureGrid(74,72),STRUCTURE_OPENABLE|STRUCTURE_GENERIC|STRUCTURE_BASE_TILE,STRUCTURE_ON_ROOF);
    SyntheticCoopContainer noPartner(fixtureGrid(75,72),STRUCTURE_OPENABLE|STRUCTURE_GENERIC|STRUCTURE_BASE_TILE,STRUCTURE_ON_GROUND,NO_PARTNER_STRUCTURE);
    SyntheticCoopContainer ambiguous(fixtureGrid(76,72));
    STRUCTURE competitor{};
    competitor.fFlags=STRUCTURE_OPENABLE;
    ambiguous.structure.pNext=&competitor;
    const std::vector<std::pair<int,bool>> onlyOrdinary{{ordinary.grid,false}};
    EXPECT_EQ(CoopObservedContainerStates({-1,ordinary.grid,ordinary.grid,door.grid,sw.grid,roof.grid,noPartner.grid,ambiguous.grid,WORLD_MAX},{}),onlyOrdinary);
    // Never discover a fixture that was not admitted by the owner.
    EXPECT_TRUE(CoopObservedContainerStates({door.grid,sw.grid,roof.grid},{}).empty());
    EXPECT_EQ(CoopOrdinaryContainerAt(ordinary.grid),&ordinary.structure);
}

TEST(CoopContainers, StructuralRayComparisonDoesNotExpandGroundGate)
{
    SyntheticFovScene scene;
    SyntheticCoopContainer crate(fixtureGrid(81,81));
    SyntheticCoopContainer wall(fixtureGrid(82,80));
    SyntheticCoopContainer behind(fixtureGrid(75,80));
    struct TravelFixture{
        const GridNo grid;
        UINT8 saved[MAXDIR]{};
        TravelFixture(GridNo g,UINT8 cost):grid(g){
            for(int i=0;i<MAXDIR;++i){saved[i]=gubWorldMovementCosts[grid][i][0];gubWorldMovementCosts[grid][i][0]=cost;}
        }
        ~TravelFixture(){for(int i=0;i<MAXDIR;++i)gubWorldMovementCosts[grid][i][0]=saved[i];}
    } crateCost(crate.grid,TRAVELCOST_OBSTACLE),wallCost(wall.grid,TRAVELCOST_WALL);
    SOLDIERTYPE observer{};
    initializeFixtureViewer(observer,fixtureGrid(80,80));
    observer.bDirection=SOUTHEAST;
    const auto normal=CoopQueryObservedVisibility(&observer);
    const auto probe=CoopQueryObservedVisibility(&observer,true);
    const auto has=[](const auto& cells,GridNo grid){return std::binary_search(cells.begin(),cells.end(),grid);};
    EXPECT_TRUE(normal.structureTiles.empty());
    EXPECT_EQ(normal.groundTiles,probe.groundTiles);
    EXPECT_EQ(normal.rooms,probe.rooms);
    EXPECT_TRUE(has(probe.structureTiles,crate.grid));
    // The original item branch deliberately refuses a diagonal obstacle,
    // even though the directional ray arrives at the object itself.
    EXPECT_FALSE(has(probe.groundTiles,crate.grid));
    EXPECT_FALSE(has(probe.structureTiles,wall.grid));
    EXPECT_FALSE(has(probe.structureTiles,behind.grid));
    EXPECT_EQ(CoopObservedContainerStates(normal.groundTiles,normal.rooms),CoopObservedContainerStates(probe.groundTiles,probe.rooms));
}

TEST(CoopContainers, DeterministicProjectionCap)
{
    std::vector<std::unique_ptr<SyntheticCoopContainer>> objects;
    std::vector<int> input;
    for(int i=0;i<65;++i){
        const auto grid=fixtureGrid(30+i,60);
        objects.push_back(std::make_unique<SyntheticCoopContainer>(grid));
        input.push_back(grid);
    }
    std::reverse(input.begin(),input.end());
    auto projected=CoopObservedContainerStates(input,{});
    ASSERT_EQ(projected.size(),64u);
    EXPECT_EQ(projected.front().first,fixtureGrid(30,60));
    EXPECT_EQ(projected.back().first,fixtureGrid(93,60));
}

#endif
