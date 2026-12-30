use serde::{Deserialize, Serialize};

// All sizes here use the software window's original DPI/logical units.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Sizing {
    pub fixed: bool,
    pub width: i32, pub height: i32,
    pub min_width: i32, pub min_height: i32,
    pub max_width: i32, pub max_height: i32, // zero means no application limit
    #[serde(default)] pub frame_width:i32,
    #[serde(default)] pub frame_height:i32,
    #[serde(default)] pub crop_left:i32,
    #[serde(default)] pub crop_top:i32,
    #[serde(default)] pub crop_right:i32,
    #[serde(default)] pub crop_bottom:i32,
}
impl Sizing {
    pub fn maximum_content(&self)->(i32,i32) {
        let axis=|original:i32,maximum:i32,frame:i32| {
            let value=if self.fixed{original}else{maximum};
            if value<=0||value>1_000_000{0}else{value.saturating_add(frame)}
        };
        (axis(self.width,self.max_width,self.frame_width),axis(self.height,self.max_height,self.frame_height))
    }
    pub fn valid(&self) -> bool {
        let dimension = |value| (1..=1_000_000).contains(&value);
        [self.frame_width,self.frame_height,self.crop_left,self.crop_top,self.crop_right,self.crop_bottom].iter().all(|n|(0..=65535).contains(n)) &&
            dimension(self.width) && dimension(self.height) && dimension(self.min_width) && dimension(self.min_height) &&
            (self.max_width == 0 || self.max_width >= self.min_width) &&
            (self.max_height == 0 || self.max_height >= self.min_height)
    }
    pub fn fit(&self, viewport_width:i32, viewport_height:i32, scroll_x:i32, scroll_y:i32)->Plan {
        let fit = |available:i32, original:i32, minimum:i32, maximum:i32| {
            if self.fixed { original } else { available.max(minimum).min(if maximum == 0 {i32::MAX} else {maximum}) }
        };
        let vw=viewport_width.max(1);let vh=viewport_height.max(1);
        let width=fit((vw-self.frame_width).max(1),self.width,self.min_width,self.max_width)+self.frame_width;
        let height=fit((vh-self.frame_height).max(1),self.height,self.min_height,self.max_height)+self.frame_height;
        let max_x=(width-vw).max(0);let max_y=(height-vh).max(0);
        let scroll_x=scroll_x.clamp(0,max_x);let scroll_y=scroll_y.clamp(0,max_y);
        Plan {x:(if max_x>0{-scroll_x}else{(vw-width)/2})-self.crop_left,
            y:(if max_y>0{-scroll_y}else{(vh-height)/2})-self.crop_top,
            width:width.saturating_add(self.crop_left).saturating_add(self.crop_right),
            height:height.saturating_add(self.crop_top).saturating_add(self.crop_bottom),
            content_width:width,content_height:height,scroll_x,scroll_y,max_x,max_y}
    }
    pub fn scrollbars(&self,full_width:i32,full_height:i32,bar_width:i32,bar_height:i32)->(bool,bool) {
        let(mut horizontal,mut vertical)=(false,false);
        for _ in 0..3 {
            let plan=self.fit(full_width-if vertical{bar_width}else{0},full_height-if horizontal{bar_height}else{0},0,0);
            horizontal|=plan.max_x>0;vertical|=plan.max_y>0;
        }
        (horizontal,vertical)
    }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Plan {pub x:i32,pub y:i32,pub width:i32,pub height:i32,pub content_width:i32,pub content_height:i32,
    pub scroll_x:i32,pub scroll_y:i32,pub max_x:i32,pub max_y:i32}

#[cfg(test)]
mod tests {
    use super::*;
    fn sizing()->Sizing {Sizing{fixed:false,width:640,height:480,min_width:320,min_height:240,max_width:0,max_height:0,
        frame_width:0,frame_height:0,crop_left:0,crop_top:0,crop_right:0,crop_bottom:0}}
    #[test] fn original_frame_is_cropped_without_changing_client_size_or_input_origin() {
        let mut s=sizing();s.fixed=true;s.crop_left=8;s.crop_top=31;s.crop_right=8;s.crop_bottom=8;
        let p=s.fit(640,480,0,0);assert_eq!((p.x,p.y,p.width,p.height),(-8,-31,656,519));
        assert_eq!((p.content_width,p.content_height,p.max_x,p.max_y),(640,480,0,0));
        assert_eq!(s.scrollbars(640,480,17,17),(false,false));
        let p=s.fit(300,200,999,999);assert_eq!((p.x+8,p.y+31),(-340,-280));
    }
    #[test] fn root_limits_follow_each_axis_and_exclude_hidden_caption_and_borders() {
        let mut s=sizing();s.max_width=800;s.frame_width=17;s.crop_left=8;s.crop_top=31;s.crop_right=8;s.crop_bottom=8;
        assert_eq!(s.maximum_content(),(817,0));s.fixed=true;assert_eq!(s.maximum_content(),(657,480));
        s.fixed=false;s.max_width=i32::MAX;assert_eq!(s.maximum_content(),(0,0));
    }
    #[test] fn fixed_content_keeps_original_client_size_and_centers() {
        let mut s=sizing();s.fixed=true;
        let p=s.fit(1000,800,0,0);assert_eq!((p.x,p.y,p.width,p.height),(180,160,640,480));
    }
    #[test] fn small_viewport_scrolls_without_shrinking_fixed_software() {
        let mut s=sizing();s.fixed=true;
        let p=s.fit(300,200,999,999);assert_eq!((p.x,p.y,p.width,p.height),(-340,-280,640,480));
        assert_eq!((p.max_x,p.max_y),(340,280));
    }
    #[test] fn application_minimums_and_maximums_are_independent_per_axis() {
        let mut s=sizing();s.max_width=800;s.max_height=600;
        let p=s.fit(1000,150,0,0);assert_eq!((p.x,p.y,p.width,p.height),(100,0,800,240));
        assert_eq!(p.max_y,90);
    }
    #[test] fn unconstrained_software_fills_viewport_and_resets_obsolete_scroll() {
        let p=sizing().fit(1100,900,200,300);assert_eq!((p.width,p.height,p.scroll_x,p.scroll_y),(1100,900,0,0));
    }
    #[test] fn inverted_and_unbounded_protocol_values_are_rejected() {
        let mut s=sizing();s.max_width=100;assert!(!s.valid());
        s.max_width=0;assert!(s.valid());s.width=i32::MAX;assert!(!s.valid());
    }
    #[test] fn scrollbars_disappear_when_both_axes_fit_without_them() {
        let mut s=sizing();s.fixed=true;
        assert_eq!(s.scrollbars(650,490,17,17),(false,false));
        assert_eq!(s.scrollbars(630,490,17,17),(true,true));
    }
    #[test] fn retained_software_scrollbars_do_not_reduce_its_original_client_size() {
        let mut s=sizing();s.fixed=true;s.frame_width=17;
        let p=s.fit(1000,800,0,0);assert_eq!(p.width,657);assert_eq!(p.height,480);
    }
    #[test] fn large_application_maximum_sentinels_do_not_force_large_allocations_or_reject_valid_windows() {
        let mut s=sizing();s.max_width=i32::MAX;s.max_height=i32::MAX;
        assert!(s.valid());let p=s.fit(900,650,0,0);assert_eq!((p.width,p.height),(900,650));
    }
}
