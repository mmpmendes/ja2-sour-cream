#pragma once
#include <string>

// The authoritative original dialog panel, not a second dialogue engine.
struct CoopNpcDialogueView {
    int source=-1, target=-1, salary=0;
    bool active=false, talking=false, ready=false;
    std::string subtitle;
};
CoopNpcDialogueView CoopReadNpcDialogue();
std::string CoopNpcModalDiagnostic();
bool CoopRpcSalaryModalHandling(int target,bool accepted);
// 0..3 = original Repeat/Friendly/Direct/Threaten; 6=Who are you;
// 7=Done; 8=advance the current subtitle. Trade/recruit have separate
// cooperative economic/ownership gates and are not enabled here.
bool CoopChooseNpcDialogue(int source,int target,int choice);
