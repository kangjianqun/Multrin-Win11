// Bounded handoff after entering a selected software window. A successful
// message delivery is not proof that a software-rendered cursor was drawn.
// Later settling passes cover delayed activation resets, without polling or
// forcing cursor visibility for the lifetime of a tab.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Owner { pub surface:usize, pub token:u32 }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Request { pub owner:Owner, pub id:u32 }
const PASSES:[u64;3]=[80,350,950];
const ACK_TIMEOUT:u64=650;
const RETRY:u64=120;
const LIFETIME:u64=2500;
const MAX_ATTEMPTS:u8=8;
#[derive(Default)]
pub struct Handoff {
    owner:Option<Owner>, entered:u64, ready:u64, pass:usize, attempts:u8,
    sequence:u32, waiting:Option<(u32,u64)>,
}
impl Handoff {
    pub fn owner(&self)->Option<Owner>{self.owner}
    pub fn pending(&self)->Option<u32>{self.waiting.map(|value|value.0)}
    pub fn reset(&mut self){self.owner=None;self.waiting=None;}
    pub fn poll(&mut self,owner:Option<Owner>,now:u64)->Option<Request> {
        if owner!=self.owner {
            self.owner=owner;self.entered=now;self.ready=now+PASSES[0];
            self.pass=0;self.attempts=0;self.waiting=None;
        }
        let owner=self.owner?;
        if now.saturating_sub(self.entered)>LIFETIME||self.attempts>=MAX_ATTEMPTS||self.pass>=PASSES.len(){return None;}
        if let Some((_,sent))=self.waiting {
            if now.saturating_sub(sent)<ACK_TIMEOUT{return None;}
            self.waiting=None;self.ready=now+RETRY;
        }
        if now<self.ready{return None;}
        self.sequence=if self.sequence>=0x7fff_ffff{1}else{self.sequence+1};
        self.attempts+=1;self.waiting=Some((self.sequence,now));
        Some(Request{owner,id:self.sequence})
    }
    pub fn complete(&mut self,request:Request,accepted:bool,now:u64)->bool {
        if self.owner!=Some(request.owner)||!self.waiting.is_some_and(|value|value.0==request.id){return false;}
        self.waiting=None;
        if accepted {
            self.pass+=1;
            self.ready=self.entered+PASSES.get(self.pass).copied().unwrap_or(LIFETIME+1);
        }else{self.ready=now+RETRY;}
        true
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn owner(surface:usize)->Owner{Owner{surface,token:42}}
    #[test] fn declined_and_lost_requests_are_retried_without_an_unbounded_loop() {
        let mut state=Handoff::default();let o=Some(owner(1));assert_eq!(state.poll(o,0),None);
        let first=state.poll(o,80).unwrap();assert!(state.complete(first,false,100));
        assert_eq!(state.poll(o,219),None);let second=state.poll(o,220).unwrap();
        assert_eq!(state.poll(o,869),None);assert_eq!(state.poll(o,870),None);
        let third=state.poll(o,990).unwrap();assert_ne!(second.id,third.id);
        assert!(!state.complete(second,true,1000));assert!(state.complete(third,true,1000));
        assert_eq!(state.poll(o,2501),None);
    }
    #[test] fn acknowledged_delivery_has_bounded_later_settling_passes() {
        let mut state=Handoff::default();let o=Some(owner(1));state.poll(o,0);
        for time in PASSES {let request=state.poll(o,time).unwrap();assert!(state.complete(request,true,time));}
        for time in [951,1500,2500,10000]{assert_eq!(state.poll(o,time),None);}
    }
    #[test] fn returning_from_toolbar_restarts_handoff_even_after_the_old_deadline() {
        let mut state=Handoff::default();let o=Some(owner(1));state.poll(o,0);
        assert_eq!(state.poll(None,50),None);assert_eq!(state.poll(None,10000),None);
        assert_eq!(state.poll(o,11000),None);assert!(state.poll(o,11080).is_some());
    }
    #[test] fn switching_away_and_back_rejects_the_first_visit_acknowledgement() {
        let mut state=Handoff::default();let o=Some(owner(1));state.poll(o,0);
        let old=state.poll(o,80).unwrap();state.poll(Some(owner(2)),100);state.poll(o,120);
        let current=state.poll(o,200).unwrap();assert_ne!(old.id,current.id);
        assert!(!state.complete(old,true,210));assert!(state.complete(current,true,210));
    }
    #[test] fn mouse_capture_or_busy_executor_deferrals_stop_at_the_attempt_budget() {
        let mut state=Handoff::default();let o=Some(owner(1));state.poll(o,0);
        for attempt in 0..MAX_ATTEMPTS {let now=80+attempt as u64*120;let request=state.poll(o,now).unwrap();assert!(state.complete(request,false,now));}
        assert_eq!(state.poll(o,1500),None);state.reset();state.poll(o,1600);assert!(state.poll(o,1680).is_some());
    }
}
